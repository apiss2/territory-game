pub mod json;
mod snapshot;

use std::cmp::Ordering;

use json::{arr, esc, num, Obj};
use tg_ai::Level;
use tg_core::{Action, Card, Game, LegalMove, Pt, Rng, Rules, Seg};

pub struct Session {
    pub game: Game,
    seed: u64,
    ai_rng: Rng,
}

fn seg_fields(o: Obj, s: &Seg) -> Obj {
    o.num("x1", s.p.x.to_f64())
        .num("y1", s.p.y.to_f64())
        .num("x2", s.q.x.to_f64())
        .num("y2", s.q.y.to_f64())
}

fn hand_json(hand: &[Card]) -> String {
    arr(hand.iter().map(|c| {
        Obj::default()
            .int("rank", c.rank)
            .str("label", c.rank_label())
            .str("suit", c.suit_label())
            .int("value", c.value())
            .end()
    }))
}

fn hands_json(g: &Game) -> String {
    arr(g.hands.iter().map(|h| hand_json(h)))
}

fn segments_json(g: &Game) -> String {
    arr(g.placed.iter().map(|p| {
        seg_fields(Obj::default().int("owner", p.owner), &p.seg)
            .str("label", &p.label)
            .int("turn", p.turn)
            .end()
    }))
}

fn claims_json(g: &Game) -> String {
    let point = |p: &Pt| arr([num(p.x.to_f64()), num(p.y.to_f64())]);
    let ring = |r: &Vec<Pt>| arr(r.iter().map(point));
    arr(g.claims.iter().map(|c| {
        Obj::default()
            .int("owner", c.owner)
            .num("area", c.face.area.to_f64())
            .str("areaExact", &c.face.area.to_string())
            .int("turn", c.turn)
            .raw("rings", arr(c.face.rings.iter().map(ring)))
            .end()
    }))
}

fn legal_json(g: &Game, extend: impl Fn(Obj, &LegalMove) -> Obj) -> String {
    let moves = g.legal_moves();
    arr(moves.iter().zip(0i64..).map(|(m, id)| {
        let mv = &m.mv;
        let equation = g.equation(g.current(), mv).unwrap();
        let fields = Obj::default()
            .int("id", id)
            .int("i", mv.i)
            .int("j", mv.j)
            .int("form", mv.form as u8)
            .int("sa", mv.sa)
            .int("sb", mv.sb)
            .str("label", &equation.label());
        extend(seg_fields(fields, &m.seg), m).end()
    }))
}

fn action_json(action: &Action) -> String {
    match action {
        Action::Play {
            player,
            cards,
            label,
            gained,
            ..
        } => {
            let names = cards.map(|c| esc(&format!("{}{}", c.suit_label(), c.rank_label())));
            Obj::default()
                .str("type", "play")
                .int("player", *player)
                .str("label", label)
                .raw("cards", arr(names))
                .num("gained", gained.to_f64())
                .end()
        }
        Action::Pass { player } => Obj::default()
            .str("type", "pass")
            .int("player", *player)
            .end(),
    }
}

fn public_fields(o: Obj, g: &Game) -> Obj {
    let scores = [g.score(0), g.score(1)];
    let winner = match scores[0].cmp(&scores[1]) {
        _ if !g.is_over() => "null",
        Ordering::Greater => "0",
        Ordering::Less => "1",
        Ordering::Equal => "-1",
    };
    o.raw("rules", Obj::default().int("turns", g.rules.turns).end())
        .int("turn", g.turn)
        .int("current", g.current())
        .int("first", g.first)
        .raw("over", g.is_over().to_string())
        .int("deckCount", g.deck.len() as i64)
        .raw("segments", segments_json(g))
        .raw("claims", claims_json(g))
        .raw("scores", arr(scores.map(|s| num(s.to_f64()))))
        .raw("scoresExact", arr(scores.map(|s| esc(&s.to_string()))))
        .raw("history", arr(g.history.iter().map(action_json)))
        .raw("winner", winner)
}

impl Session {
    pub fn new(seed: u64, first: u8) -> Session {
        Session {
            game: Game::new(seed, first, Rules::default()),
            seed,
            ai_rng: Rng::new(seed.wrapping_mul(31).wrapping_add(7)),
        }
    }

    pub fn state_json(&self) -> String {
        let g = &self.game;
        let gain = |m: &LegalMove| g.gain_with(g.current(), &m.seg).to_f64();
        public_fields(Obj::default(), g)
            .raw("hands", hands_json(g))
            .raw("legal", legal_json(g, |o, m| o.num("gain", gain(m))))
            .end()
    }

    pub fn state_json_for(&self, viewer: u8) -> Result<String, String> {
        let g = &self.game;
        let hand = g.hands.get(viewer as usize).ok_or("bad_player")?;
        let legal = if viewer == g.current() {
            legal_json(g, |o, _| o)
        } else {
            arr([])
        };
        Ok(public_fields(Obj::default().int("viewer", viewer), g)
            .raw("hand", hand_json(hand))
            .int("oppHandCount", g.hands[1 - viewer as usize].len() as i64)
            .raw("legal", legal)
            .end())
    }

    pub fn play_as(&mut self, player: u8, expected_turn: u32, id: usize) -> Result<(), String> {
        let g = &self.game;
        let rejection = if player > 1 {
            "bad_player"
        } else if g.is_over() {
            "game_over"
        } else if expected_turn != g.turn as u32 {
            "stale_turn"
        } else if player != g.current() {
            "not_your_turn"
        } else {
            return self.play(id).map_err(|_| "illegal_move".into());
        };
        Err(rejection.into())
    }

    pub fn play(&mut self, id: usize) -> Result<(), String> {
        let moves = self.game.legal_moves();
        let chosen = moves.get(id);
        let m = chosen.ok_or_else(|| format!("no legal move with id {id}"))?;
        self.game.play(&m.mv).expect("legal move");
        Ok(())
    }

    pub fn cpu(&mut self, level: u8) -> Result<(), String> {
        if self.game.is_over() {
            return Err("game over".into());
        }
        let level = Level::ALL.get(level as usize).ok_or("bad level")?;
        let mv = tg_ai::choose(&self.game, *level, &mut self.ai_rng);
        self.game
            .play(&mv.expect("a turn always has a legal move"))
            .expect("legal move");
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_play_cpu_and_errors() {
        let mut s = Session::new(42, 0);
        let init = s.state_json();
        assert!(init.contains("\"turn\":0"));
        assert!(init.contains("\"winner\":null"));
        assert_eq!(s.play(999_999), Err("no legal move with id 999999".into()));
        assert_eq!(s.cpu(3), Err("bad level".into()));
        assert_eq!(s.state_json(), init);
        for result in [s.play(0), s.cpu(0), s.cpu(2)] {
            assert_eq!(result, Ok(()));
        }
        while !s.game.is_over() {
            assert_eq!(s.cpu(1), Ok(()));
        }
        assert_eq!(s.cpu(0), Err("game over".into()));
        assert!(s.state_json().contains("\"over\":true"));
    }

    #[test]
    fn winner_follows_final_scores() {
        let mut seen = [false; 2];
        for seed in 0..4 {
            let mut s = Session::new(seed, 0);
            while !s.game.is_over() {
                assert!(s.state_json().contains("\"winner\":null"));
                s.cpu(1 - s.game.current()).unwrap();
            }
            let winner = usize::from(s.game.score(1) > s.game.score(0));
            assert_ne!(s.game.score(0), s.game.score(1));
            assert!(s.state_json().contains(&format!("\"winner\":{winner}")));
            seen[winner] = true;
        }
        assert!(seen[0]);
        let mut draw = Session::new(1, 0);
        draw.game.turn = draw.game.rules.turns;
        assert!(draw.state_json().contains("\"winner\":-1"));
    }

    #[test]
    fn view_does_not_depend_on_hidden_cards() {
        let mut s = Session::new(42, 1);
        let mut rng = Rng::new(9);
        loop {
            for viewer in [0, 1] {
                let other = Session {
                    game: s.game.determinize(viewer, &mut rng),
                    seed: 0,
                    ai_rng: Rng::new(0),
                };
                assert_ne!(hands_json(&other.game), hands_json(&s.game));
                assert_eq!(other.state_json_for(viewer), s.state_json_for(viewer));
            }
            if s.game.turn >= 12 {
                break;
            }
            s.cpu(0).unwrap();
        }
    }

    #[test]
    fn view_contains_own_hand_and_legal_only_on_own_turn() {
        let s = Session::new(42, 1);
        let mine = s.state_json_for(1).unwrap();
        assert!(mine.starts_with("{\"viewer\":1,"));
        assert!(mine.contains(&format!("\"hand\":{}", hand_json(&s.game.hands[1]))));
        assert!(mine.contains("\"oppHandCount\":6"));
        assert!(mine.contains("\"legal\":[{"));
        assert!(!mine.contains("\"hands\""));
        assert!(!mine.contains("\"gain\""));
        let theirs = s.state_json_for(0).unwrap();
        assert!(theirs.contains(&format!("\"hand\":{}", hand_json(&s.game.hands[0]))));
        assert!(theirs.contains("\"legal\":[]"));
        assert_eq!(s.state_json_for(2), Err("bad_player".into()));
    }

    #[test]
    fn play_as_validates_sender_turn_and_move() {
        let mut s = Session::new(42, 1);
        let before = s.state_json();
        let rejected = [
            (2, 0, 0, "bad_player"),
            (0, 0, 0, "not_your_turn"),
            (1, 1, 0, "stale_turn"),
            (1, 256, 0, "stale_turn"),
            (1, 0, 999_999, "illegal_move"),
        ];
        for (player, turn, id, code) in rejected {
            assert_eq!(s.play_as(player, turn, id), Err(code.into()));
            assert_eq!(s.state_json(), before);
        }
        assert_eq!(s.play_as(1, 0, 0), Ok(()));
        assert_eq!(s.play_as(1, 0, 0), Err("stale_turn".into()));
        assert_eq!(s.play_as(1, 1, 0), Err("not_your_turn".into()));
        while !s.game.is_over() {
            let (player, turn) = (s.game.current(), s.game.turn as u32);
            assert_eq!(s.play_as(player, turn, 0), Ok(()));
        }
        assert_eq!(s.play_as(0, 16, 0), Err("game_over".into()));
    }
}
