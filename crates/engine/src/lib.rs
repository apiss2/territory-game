pub mod json;
mod snapshot;

use json::{arr, esc, Obj};
use tg_ai::Level;
use tg_core::game::Action;
use tg_core::{Card, Game, LegalMove, Pt, Rng, Rules, Seg, Q};

pub struct Session {
    pub game: Game,
    seed: u64,
    ai_rng: Rng,
}

fn pt_pair(p: &Pt) -> String {
    format!("[{},{}]", json::num(p.x.to_f64()), json::num(p.y.to_f64()))
}

fn seg_fields(o: Obj, s: &Seg) -> Obj {
    o.num("x1", s.p.x.to_f64())
        .num("y1", s.p.y.to_f64())
        .num("x2", s.q.x.to_f64())
        .num("y2", s.q.y.to_f64())
}

pub fn error_json(msg: &str) -> String {
    Obj::new().str("error", msg).end()
}

fn hand_json(hand: &[Card]) -> String {
    arr(hand.iter().map(|c| {
        Obj::new()
            .int("rank", c.rank as i64)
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
        seg_fields(Obj::new().int("owner", p.owner as i64), &p.seg)
            .str("label", &p.label)
            .int("turn", p.turn as i64)
            .end()
    }))
}

fn claims_json(g: &Game) -> String {
    arr(g.claims.iter().map(|c| {
        let rings = arr(c.face.rings.iter().map(|r| arr(r.iter().map(pt_pair))));
        Obj::new()
            .int("owner", c.owner as i64)
            .num("area", c.face.area.to_f64())
            .str("areaExact", &c.face.area.to_string())
            .int("turn", c.turn as i64)
            .raw("rings", rings)
            .end()
    }))
}

fn move_fields(g: &Game, player: u8, id: usize, m: &LegalMove) -> Obj {
    let mv = &m.mv;
    seg_fields(
        Obj::new()
            .int("id", id as i64)
            .int("i", mv.i as i64)
            .int("j", mv.j as i64)
            .int("form", mv.form as i64)
            .int("sa", mv.sa as i64)
            .int("sb", mv.sb as i64)
            .str("label", &g.move_label(player, mv)),
        &m.seg,
    )
}

fn legal_json(g: &Game, extend: impl Fn(Obj, &LegalMove) -> Obj) -> String {
    let player = g.current();
    arr(g
        .legal_moves()
        .iter()
        .enumerate()
        .map(|(id, m)| extend(move_fields(g, player, id, m), m).end()))
}

fn scored_legal_json(g: &Game) -> String {
    legal_json(g, |o, m| {
        o.num("gain", g.gain_with(g.current(), &m.seg).to_f64())
    })
}

fn history_json(g: &Game) -> String {
    arr(g.history.iter().map(|a| match a {
        Action::Play {
            player,
            cards,
            label,
            gained,
            ..
        } => Obj::new()
            .str("type", "play")
            .int("player", *player as i64)
            .str("label", label)
            .raw(
                "cards",
                arr(cards
                    .iter()
                    .map(|c| esc(&format!("{}{}", c.suit_label(), c.rank_label())))),
            )
            .num("gained", gained.to_f64())
            .end(),
        Action::Pass { player } => Obj::new()
            .str("type", "pass")
            .int("player", *player as i64)
            .end(),
    }))
}

fn winner_json(over: bool, s0: Q, s1: Q) -> &'static str {
    if !over {
        "null"
    } else if s0 > s1 {
        "0"
    } else if s1 > s0 {
        "1"
    } else {
        "-1"
    }
}

fn public_fields(o: Obj, g: &Game) -> Obj {
    let (s0, s1) = (g.score(0), g.score(1));
    o.raw("rules", Obj::new().int("turns", g.rules.turns as i64).end())
        .int("turn", g.turn as i64)
        .int("current", g.current() as i64)
        .int("first", g.first as i64)
        .bool("over", g.is_over())
        .int("deckCount", g.deck.len() as i64)
        .raw("segments", segments_json(g))
        .raw("claims", claims_json(g))
        .raw(
            "scores",
            arr([json::num(s0.to_f64()), json::num(s1.to_f64())]),
        )
        .raw(
            "scoresExact",
            arr([esc(&s0.to_string()), esc(&s1.to_string())]),
        )
        .raw("history", history_json(g))
        .raw("winner", winner_json(g.is_over(), s0, s1))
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
        public_fields(Obj::new(), g)
            .raw("hands", hands_json(g))
            .raw("legal", scored_legal_json(g))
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
        Ok(public_fields(Obj::new().int("viewer", viewer as i64), g)
            .raw("hand", hand_json(hand))
            .int("oppHandCount", g.hands[1 - viewer as usize].len() as i64)
            .raw("legal", legal)
            .end())
    }

    pub fn play_as(&mut self, player: u8, expected_turn: u32, id: usize) -> Result<(), String> {
        if player > 1 {
            return Err("bad_player".into());
        }
        if self.game.is_over() {
            return Err("game_over".into());
        }
        if expected_turn != self.game.turn as u32 {
            return Err("stale_turn".into());
        }
        if player != self.game.current() {
            return Err("not_your_turn".into());
        }
        self.play(id).map_err(|_| "illegal_move".into())
    }

    pub fn play(&mut self, id: usize) -> Result<(), String> {
        let moves = self.game.legal_moves();
        let m = moves
            .get(id)
            .ok_or_else(|| format!("no legal move with id {id}"))?;
        self.game
            .play(&m.mv)
            .map(|_| ())
            .map_err(|e| format!("{e:?}"))
    }

    pub fn cpu(&mut self, level: u8) -> Result<(), String> {
        if self.game.is_over() {
            return Err("game over".into());
        }
        let level = Level::from_u8(level).ok_or("bad level")?;
        let mv = tg_ai::choose(&self.game, level, &mut self.ai_rng).ok_or("no legal move")?;
        self.game
            .play(&mv)
            .map(|_| ())
            .map_err(|e| format!("{e:?}"))
    }

    pub fn play_json(&mut self, id: usize) -> String {
        match self.play(id) {
            Ok(()) => self.state_json(),
            Err(e) => error_json(&e),
        }
    }

    pub fn cpu_json(&mut self, level: u8) -> String {
        match self.cpu(level) {
            Ok(()) => self.state_json(),
            Err(e) => error_json(&e),
        }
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
        assert!(s.play_json(999_999).contains("\"error\":"));
        assert!(s.cpu_json(99).contains("\"error\":"));
        assert!(!s.play_json(0).contains("\"error\":"));
        assert!(!s.cpu_json(0).contains("\"error\":"));
        assert!(!s.cpu_json(2).contains("\"error\":"));
        while !s.game.is_over() {
            assert!(!s.cpu_json(1).contains("\"error\":"));
        }
        assert!(s.cpu_json(0).contains("\"error\":\"game over\""));
        let fin = s.state_json();
        assert!(fin.contains("\"over\":true"));
        assert!(!fin.contains("\"winner\":null"));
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

    #[test]
    fn winner_json_variants() {
        assert_eq!(winner_json(false, Q::int(10), Q::int(0)), "null");
        assert_eq!(winner_json(true, Q::int(10), Q::int(5)), "0");
        assert_eq!(winner_json(true, Q::int(5), Q::int(10)), "1");
        assert_eq!(winner_json(true, Q::int(5), Q::int(5)), "-1");
    }
}
