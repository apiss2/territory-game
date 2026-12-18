pub mod json;

use json::{arr, esc, Obj};
use tg_ai::Level;
use tg_core::game::Action;
use tg_core::{Game, Pt, Rng, Rules, Seg, Q};

pub struct Session {
    pub game: Game,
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

fn hands_json(g: &Game) -> String {
    arr(g.hands.iter().map(|h| {
        arr(h.iter().map(|c| {
            Obj::new()
                .int("rank", c.rank as i64)
                .str("label", c.rank_label())
                .str("suit", c.suit_label())
                .int("value", c.value())
                .end()
        }))
    }))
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

fn legal_json(g: &Game, player: u8) -> String {
    arr(g.legal_moves().iter().enumerate().map(|(id, m)| {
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
        .num("gain", g.gain_with(player, &m.seg).to_f64())
        .end()
    }))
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

impl Session {
    pub fn new(seed: u64, first: u8) -> Session {
        Session {
            game: Game::new(seed, first, Rules::default()),
            ai_rng: Rng::new(seed.wrapping_mul(31).wrapping_add(7)),
        }
    }

    pub fn state_json(&self) -> String {
        let g = &self.game;
        let player = g.current();
        let (s0, s1) = (g.score(0), g.score(1));
        Obj::new()
            .raw("rules", Obj::new().int("turns", g.rules.turns as i64).end())
            .int("turn", g.turn as i64)
            .int("current", player as i64)
            .int("first", g.first as i64)
            .bool("over", g.is_over())
            .int("deckCount", g.deck.len() as i64)
            .raw("hands", hands_json(g))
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
            .raw("legal", legal_json(g, player))
            .raw("history", history_json(g))
            .raw("winner", winner_json(g.is_over(), s0, s1))
            .end()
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
    fn winner_json_variants() {
        assert_eq!(winner_json(false, Q::int(10), Q::int(0)), "null");
        assert_eq!(winner_json(true, Q::int(10), Q::int(5)), "0");
        assert_eq!(winner_json(true, Q::int(5), Q::int(10)), "1");
        assert_eq!(winner_json(true, Q::int(5), Q::int(5)), "-1");
    }
}
