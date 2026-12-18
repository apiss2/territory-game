//! ローカル対局のセッションと JSON API。
//!
//! WASM（ブラウザ）と CLI の両方から同じ関数を呼ぶので、フロントエンドから見た
//! API の仕様はこのファイルが正になる。仕様は docs/engine-api.md にも書いている。

pub mod json;

use json::{arr, esc, Obj};
use tg_ai::Level;
use tg_core::game::Action;
use tg_core::{Game, Pt, Rng, Rules, Seg};

pub struct Session {
    pub game: Game,
    ai_rng: Rng,
}

fn pt_pair(p: &Pt) -> String {
    format!("[{},{}]", json::num(p.x.to_f64()), json::num(p.y.to_f64()))
}

fn seg_fields(o: Obj, s: &Seg) -> Obj {
    o.num("x1", s.p.x.to_f64()).num("y1", s.p.y.to_f64()).num("x2", s.q.x.to_f64()).num("y2", s.q.y.to_f64())
}

pub fn error_json(msg: &str) -> String {
    Obj::new().str("error", msg).end()
}

impl Session {
    pub fn new(seed: u64, first: u8, edges_count: bool) -> Session {
        let rules = Rules { edges_count, ..Rules::default() };
        Session { game: Game::new(seed, first, rules), ai_rng: Rng::new(seed.wrapping_mul(31).wrapping_add(7)) }
    }

    /// 現在の局面の JSON。両者の手札を含む（CPU 側の手札を隠すのは UI の責任）
    pub fn state_json(&self) -> String {
        let g = &self.game;
        let hands = arr(g.hands.iter().map(|h| {
            arr(h.iter().map(|c| {
                Obj::new().int("rank", c.rank as i64).str("label", c.rank_label()).str("suit", c.suit_label()).int("value", c.value()).end()
            }))
        }));
        let segments = arr(g.placed.iter().map(|p| {
            seg_fields(Obj::new().int("owner", p.owner as i64), &p.seg).str("label", &p.label).int("turn", p.turn as i64).end()
        }));
        let claims = arr(g.claims.iter().map(|c| {
            let rings = arr(c.face.rings.iter().map(|r| arr(r.iter().map(pt_pair))));
            Obj::new()
                .int("owner", c.owner as i64)
                .num("area", c.face.area.to_f64())
                .str("areaExact", &c.face.area.to_string())
                .int("turn", c.turn as i64)
                .raw("rings", rings)
                .end()
        }));
        let player = g.current();
        let legal = arr(g.legal_moves().iter().enumerate().map(|(id, m)| {
            let mv = &m.mv;
            let quadrant = match mv.quadrant {
                Some(q) => q.to_string(),
                None => "null".into(),
            };
            seg_fields(
                Obj::new()
                    .int("id", id as i64)
                    .int("i", mv.i as i64)
                    .int("j", mv.j as i64)
                    .int("form", mv.form as i64)
                    .int("sa", mv.sa as i64)
                    .int("sb", mv.sb as i64)
                    .raw("quadrant", quadrant)
                    .str("label", &g.move_label(player, mv)),
                &m.seg,
            )
            .num("gain", g.gain_with(player, &m.seg).to_f64())
            .end()
        }));
        let history = arr(g.history.iter().map(|a| match a {
            Action::Play { player, cards, label, gained, .. } => Obj::new()
                .str("type", "play")
                .int("player", *player as i64)
                .str("label", label)
                .raw("cards", arr(cards.iter().map(|c| esc(&format!("{}{}", c.suit_label(), c.rank_label())))))
                .num("gained", gained.to_f64())
                .end(),
            Action::Pass { player } => Obj::new().str("type", "pass").int("player", *player as i64).end(),
        }));
        let (s0, s1) = (g.score(0), g.score(1));
        let winner = if !g.is_over() {
            "null".to_string()
        } else if s0 > s1 {
            "0".into()
        } else if s1 > s0 {
            "1".into()
        } else {
            "-1".into()
        };
        Obj::new()
            .raw("rules", Obj::new().bool("edgesCount", g.rules.edges_count).int("turns", g.rules.turns as i64).end())
            .int("turn", g.turn as i64)
            .int("current", player as i64)
            .int("first", g.first as i64)
            .bool("over", g.is_over())
            .bool("opening", g.is_opening())
            .int("deckCount", g.deck.len() as i64)
            .raw("hands", hands)
            .raw("segments", segments)
            .raw("claims", claims)
            .raw("scores", arr([json::num(s0.to_f64()), json::num(s1.to_f64())]))
            .raw("scoresExact", arr([esc(&s0.to_string()), esc(&s1.to_string())]))
            .raw("legal", legal)
            .raw("history", history)
            .raw("winner", winner)
            .end()
    }

    /// `legal` 配列の id を指定して指す
    pub fn play(&mut self, id: usize) -> Result<(), String> {
        let moves = self.game.legal_moves();
        let m = moves.get(id).ok_or_else(|| format!("no legal move with id {id}"))?;
        self.game.play(&m.mv).map(|_| ()).map_err(|e| format!("{e:?}"))
    }

    /// 現在の手番を CPU に指させる。level: 0 = 弱い, 1 = 普通, 2 = 強い
    pub fn cpu(&mut self, level: u8) -> Result<(), String> {
        if self.game.is_over() {
            return Err("game over".into());
        }
        let level = Level::from_u8(level).ok_or("bad level")?;
        let mv = tg_ai::choose(&self.game, level, &mut self.ai_rng).ok_or("no legal move")?;
        self.game.play(&mv).map(|_| ()).map_err(|e| format!("{e:?}"))
    }

    // --- 文字列を返す API（WASM / CLI 共通） ---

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
