//! ゲームの進行とルール判定

use std::collections::BTreeSet;

use crate::arrangement::{bounded_faces, split_points, Face};
use crate::cards::{shuffled_deck, Card};
use crate::geom::{Line, Seg, BOARD};
use crate::rational::Q;
use crate::rng::Rng;

/// ルールの細部。原文で決まっていない部分をオプションにしている
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rules {
    /// 盤面の端を「自分の辺」として領域を閉じられるか（デフォルト: false）
    pub edges_count: bool,
    /// 総ターン数（先攻・後攻あわせて）
    pub turns: u8,
    pub hand_size: usize,
}

impl Default for Rules {
    fn default() -> Self {
        Rules { edges_count: false, turns: 16, hand_size: 6 }
    }
}

/// 直線の形
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Form {
    /// y = ±a x ± b
    Normal = 0,
    /// y = ±(1/a) x ± b
    Reciprocal = 1,
    /// x = ±a y ± b
    Swapped = 2,
}

impl Form {
    pub const ALL: [Form; 3] = [Form::Normal, Form::Reciprocal, Form::Swapped];

    pub fn from_u8(v: u8) -> Option<Form> {
        match v {
            0 => Some(Form::Normal),
            1 => Some(Form::Reciprocal),
            2 => Some(Form::Swapped),
            _ => None,
        }
    }
}

/// 1手。手札の i 番目を係数 a、j 番目を係数 b に使う
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Move {
    pub i: u8,
    pub j: u8,
    pub form: Form,
    /// a の符号（+1 / -1）
    pub sa: i8,
    /// b の符号（+1 / -1）
    pub sb: i8,
}

/// 係数の値と形から直線を作る。逆数形で a = 0 のときは None
pub fn make_line(va: i64, vb: i64, form: Form, sa: i8, sb: i8) -> Option<Line> {
    let (sa, sb) = (sa as i64, sb as i64);
    match form {
        // y = sa*va x + sb*vb  →  sa*va x - y = -sb*vb
        Form::Normal => Line::new(sa * va, -1, -sb * vb),
        // y = (sa/va) x + sb*vb  →  sa x - va y = -sb*va*vb
        Form::Reciprocal => {
            if va == 0 {
                None
            } else {
                Line::new(sa, -va, -sb * va * vb)
            }
        }
        // x = sa*va y + sb*vb  →  x - sa*va y = sb*vb
        Form::Swapped => Line::new(1, -sa * va, sb * vb),
    }
}

/// 表示用の式（例: "y = 8x + 5", "y = -(1/8)x + 5", "x = 8y - 5"）
pub fn line_label(va: i64, vb: i64, form: Form, sa: i8, sb: i8) -> String {
    let (lhs, var) = match form {
        Form::Swapped => ("x", "y"),
        _ => ("y", "x"),
    };
    let k = sa as i64 * va;
    let term = match form {
        Form::Reciprocal => {
            let sign = if sa < 0 { "-" } else { "" };
            if va == 1 {
                format!("{sign}{var}")
            } else {
                format!("{sign}(1/{va}){var}")
            }
        }
        _ => match k {
            0 => String::new(),
            1 => var.to_string(),
            -1 => format!("-{var}"),
            k => format!("{k}{var}"),
        },
    };
    let c = sb as i64 * vb;
    let rhs = if term.is_empty() {
        format!("{c}")
    } else if c > 0 {
        format!("{term} + {c}")
    } else if c < 0 {
        format!("{term} - {}", -c)
    } else {
        term
    };
    format!("{lhs} = {rhs}")
}

#[derive(Clone, Debug)]
pub struct Placed {
    pub owner: u8,
    pub seg: Seg,
    pub label: String,
    pub turn: u8,
}

#[derive(Clone, Debug)]
pub struct Claim {
    pub owner: u8,
    pub face: Face,
    pub turn: u8,
}

#[derive(Clone, Debug)]
pub enum Action {
    Play { player: u8, mv: Move, cards: [Card; 2], label: String, gained: Q },
    Pass { player: u8 },
}

#[derive(Clone, Copy, Debug)]
pub struct LegalMove {
    pub mv: Move,
    pub seg: Seg,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PlayError {
    GameOver,
    BadCardIndex,
    NoSuchLine,
    OutOfArea,
    DuplicateLine,
}

#[derive(Clone, Debug)]
pub struct Game {
    pub rules: Rules,
    pub deck: Vec<Card>,
    pub hands: [Vec<Card>; 2],
    pub first: u8,
    pub turn: u8,
    pub placed: Vec<Placed>,
    pub claims: Vec<Claim>,
    pub history: Vec<Action>,
}

impl Game {
    pub fn new(seed: u64, first: u8, rules: Rules) -> Game {
        let mut rng = Rng::new(seed);
        let mut deck = shuffled_deck(&mut rng);
        let mut hands = [Vec::new(), Vec::new()];
        for _ in 0..rules.hand_size {
            for h in hands.iter_mut() {
                h.push(deck.pop().unwrap());
            }
        }
        let mut g = Game { rules, deck, hands, first: first & 1, turn: 0, placed: Vec::new(), claims: Vec::new(), history: Vec::new() };
        g.skip_forced_passes();
        g
    }

    pub fn current(&self) -> u8 {
        (self.first + self.turn) % 2
    }

    pub fn is_over(&self) -> bool {
        self.turn >= self.rules.turns
    }

    pub fn score(&self, player: u8) -> Q {
        self.claims.iter().filter(|c| c.owner == player).fold(Q::ZERO, |a, c| a + c.face.area)
    }

    /// 手が作る線分（ルール上の可否も判定）
    pub fn move_segment(&self, player: u8, mv: &Move) -> Result<Seg, PlayError> {
        if self.is_over() {
            return Err(PlayError::GameOver);
        }
        let hand = &self.hands[player as usize];
        let (i, j) = (mv.i as usize, mv.j as usize);
        if i == j || i >= hand.len() || j >= hand.len() {
            return Err(PlayError::BadCardIndex);
        }
        let line = make_line(hand[i].value(), hand[j].value(), mv.form, mv.sa, mv.sb).ok_or(PlayError::NoSuchLine)?;
        let seg = Seg::clip(line, BOARD).ok_or(PlayError::OutOfArea)?;
        if self.placed.iter().any(|p| p.seg.line == line) {
            return Err(PlayError::DuplicateLine);
        }
        Ok(seg)
    }

    pub fn move_label(&self, player: u8, mv: &Move) -> String {
        let hand = &self.hands[player as usize];
        line_label(hand[mv.i as usize].value(), hand[mv.j as usize].value(), mv.form, mv.sa, mv.sb)
    }

    /// 現在の手番の合法手。符号の違いで同じ直線になる重複（係数0のとき）は除く
    pub fn legal_moves(&self) -> Vec<LegalMove> {
        if self.is_over() {
            return Vec::new();
        }
        let player = self.current();
        let n = self.hands[player as usize].len();
        let mut seen: BTreeSet<(u8, u8, Form, Line)> = BTreeSet::new();
        let mut out = Vec::new();
        for i in 0..n as u8 {
            for j in 0..n as u8 {
                if i == j {
                    continue;
                }
                for form in Form::ALL {
                    for sa in [1i8, -1] {
                        for sb in [1i8, -1] {
                            let mv = Move { i, j, form, sa, sb };
                            if let Ok(seg) = self.move_segment(player, &mv) {
                                if seen.insert((i, j, form, seg.line)) {
                                    out.push(LegalMove { mv, seg });
                                }
                            }
                        }
                    }
                }
            }
        }
        out
    }

    /// 現在の手番の合法な直線（カードの違いを無視して直線ごとに1つ）
    pub fn legal_lines(&self) -> Vec<LegalMove> {
        let mut seen: BTreeSet<Line> = BTreeSet::new();
        self.legal_moves().into_iter().filter(|m| seen.insert(m.seg.line)).collect()
    }

    /// `player` が線分 `seg` を引いたときに新たに獲得する面
    pub fn new_claims_with(&self, player: u8, seg: &Seg) -> Vec<Face> {
        let mut own: Vec<Seg> = self.placed.iter().filter(|p| p.owner == player).map(|p| p.seg).collect();
        // 自分の線分と2回以上交わらない線分は新しい閉領域を作れない（盤端を辺に数えない場合）
        if !self.rules.edges_count {
            let hits = own.iter().filter(|s| s.intersect(seg).is_some()).count();
            if hits < 2 {
                return Vec::new();
            }
        }
        own.push(*seg);
        let mut graph = own.clone();
        if self.rules.edges_count {
            graph.extend_from_slice(&Seg::board_edges());
        }
        let faces = bounded_faces(&graph);
        if faces.is_empty() {
            return faces;
        }
        // 相手の線分を自分の線分との交点で切り、各区間の中点が入っている面は妨害されている
        let mut blocked = vec![false; faces.len()];
        for p in self.placed.iter().filter(|p| p.owner != player) {
            let pts = split_points(&p.seg, &own);
            for w in pts.windows(2) {
                let m = crate::geom::Pt::mid(&w[0], &w[1]);
                for (k, f) in faces.iter().enumerate() {
                    if !blocked[k] && f.contains(&m) {
                        blocked[k] = true;
                    }
                }
            }
        }
        faces
            .into_iter()
            .zip(blocked)
            .filter(|(f, b)| {
                if *b {
                    return false;
                }
                let ip = f.interior_point();
                !self.claims.iter().any(|c| c.face.contains(&ip))
            })
            .map(|(f, _)| f)
            .collect()
    }

    pub fn gain_with(&self, player: u8, seg: &Seg) -> Q {
        self.new_claims_with(player, seg).iter().fold(Q::ZERO, |a, f| a + f.area)
    }

    /// 手を指す。戻り値はこの手で獲得した面積
    pub fn play(&mut self, mv: &Move) -> Result<Q, PlayError> {
        let player = self.current();
        let seg = self.move_segment(player, mv)?;
        let label = self.move_label(player, mv);
        let faces = self.new_claims_with(player, &seg);
        let gained = faces.iter().fold(Q::ZERO, |a, f| a + f.area);
        for face in faces {
            self.claims.push(Claim { owner: player, face, turn: self.turn });
        }
        self.placed.push(Placed { owner: player, seg, label: label.clone(), turn: self.turn });

        let hand = &mut self.hands[player as usize];
        let (i, j) = (mv.i as usize, mv.j as usize);
        let cards = [hand[i], hand[j]];
        hand.remove(i.max(j));
        hand.remove(i.min(j));
        for _ in 0..2 {
            if let Some(c) = self.deck.pop() {
                hand.push(c);
            }
        }
        self.history.push(Action::Play { player, mv: *mv, cards, label, gained });
        self.turn += 1;
        self.skip_forced_passes();
        Ok(gained)
    }

    /// 合法手がない手番は強制パス
    fn skip_forced_passes(&mut self) {
        while !self.is_over() && self.legal_moves().is_empty() {
            self.history.push(Action::Pass { player: self.current() });
            self.turn += 1;
        }
    }

    /// `viewer` から見えない情報（相手の手札と山札の順序）をランダムに作り直したコピー。
    /// CPU が相手の手札を覗かずに先読みするために使う
    pub fn determinize(&self, viewer: u8, rng: &mut Rng) -> Game {
        let mut g = self.clone();
        let opp = (1 - viewer) as usize;
        let mut unseen: Vec<Card> = g.deck.drain(..).collect();
        unseen.extend(g.hands[opp].drain(..));
        // 見えないカードの元の並び（＝相手の実際の手札）に結果が依存しないよう、先にソートする
        unseen.sort_by_key(|c| (c.rank, c.suit));
        rng.shuffle(&mut unseen);
        let n = self.hands[opp].len();
        g.hands[opp] = unseen.split_off(unseen.len() - n);
        g.deck = unseen;
        g
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::Card;
    use crate::geom::Pt;

    fn c(rank: u8) -> Card {
        Card { rank, suit: 0 }
    }

    /// 手札を固定したゲーム
    fn fixed(h0: &[u8], h1: &[u8], rules: Rules) -> Game {
        let mut g = Game::new(1, 0, rules);
        g.hands[0] = h0.iter().map(|&r| c(r)).collect();
        g.hands[1] = h1.iter().map(|&r| c(r)).collect();
        g
    }

    #[test]
    fn labels() {
        assert_eq!(line_label(8, 5, Form::Normal, 1, 1), "y = 8x + 5");
        assert_eq!(line_label(8, 5, Form::Reciprocal, -1, 1), "y = -(1/8)x + 5");
        assert_eq!(line_label(8, 5, Form::Swapped, 1, -1), "x = 8y - 5");
        assert_eq!(line_label(0, 5, Form::Normal, 1, -1), "y = -5");
        assert_eq!(line_label(1, 0, Form::Normal, -1, 1), "y = -x");
        assert_eq!(line_label(0, 0, Form::Swapped, 1, 1), "x = 0");
    }

    #[test]
    fn lines_match_forms() {
        // y = 8x + 5 は点 (0,5), (1,13) を通る
        let l = make_line(8, 5, Form::Normal, 1, 1).unwrap();
        assert!(l.contains(&Pt::int(0, 5)) && l.contains(&Pt::int(1, 13)));
        // y = -(1/8)x + 5 は (8,4) を通る
        let l = make_line(8, 5, Form::Reciprocal, -1, 1).unwrap();
        assert!(l.contains(&Pt::int(8, 4)) && l.contains(&Pt::int(0, 5)));
        // x = 8y - 5 は (3,1) を通る
        let l = make_line(8, 5, Form::Swapped, 1, -1).unwrap();
        assert!(l.contains(&Pt::int(3, 1)) && l.contains(&Pt::int(-5, 0)));
        assert!(make_line(0, 5, Form::Reciprocal, 1, 1).is_none());
    }

    #[test]
    fn opening_uses_full_board() {
        let mut g = fixed(&[1, 2, 3, 4, 5, 6], &[1, 2, 3, 4, 5, 6], Rules::default());
        // y = -x + 3 を初手から盤面全体 (-7, 10)〜(10, -7) に引ける
        let mv = Move { i: 0, j: 2, form: Form::Normal, sa: -1, sb: 1 };
        assert_eq!(g.play(&mv), Ok(Q::ZERO));
        assert_eq!(g.placed[0].seg.p, Pt::int(-7, 10));
        assert_eq!(g.placed[0].seg.q, Pt::int(10, -7));
        assert_eq!(g.hands[0].len(), 6);
        assert_eq!(g.current(), 1);
    }

    #[test]
    fn duplicate_line_forbidden_across_players_and_forms() {
        let mut g = fixed(&[1, 12, 3, 4, 5, 6], &[1, 13, 3, 4, 5, 6], Rules::default());
        g.turn = 1;
        g.first = 1; // current = (1 + 1) % 2 = 0
        // y = x（A と Q）
        g.play(&Move { i: 0, j: 1, form: Form::Normal, sa: 1, sb: 1 }).unwrap();
        // 相手が x = y（A と K、③の形）を引こうとすると同じ直線
        let r = g.play(&Move { i: 0, j: 1, form: Form::Swapped, sa: 1, sb: 1 });
        assert_eq!(r, Err(PlayError::DuplicateLine));
    }

    /// 3本で三角形を作ると獲得できる
    #[test]
    fn claim_triangle_and_blocking() {
        // P0: y = 0 (Q,Q... 係数0), x = 0, x + y = 4 を引く。間に P1 が無関係な線を引く
        let mut g = fixed(&[12, 13, 12, 13, 1, 4], &[10, 10, 10, 10, 10, 10], Rules::default());
        g.turn = 2; // P0 の手番（first=0, turn=2）
        g.rules.turns = 16;
        // y = 0x + 0（Q, K）
        g.play(&Move { i: 0, j: 1, form: Form::Normal, sa: 1, sb: 1 }).unwrap();
        // P1: y = 10x + 10 → x = -2..0 で盤面を縦断、(0,4)-(4,0) の三角形には入らない
        let p1 = Game::find_move(&g, |l| l == Line::new(10, -1, -10).unwrap());
        g.play(&p1).unwrap();
        // P0: x = 0y + 0（Q, K の残りが手札の 0,1 番目に来ている）
        let x0 = Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap());
        g.play(&x0).unwrap();
        // P1: y = -10x - 10 も x = -2..0 なので三角形に入らない
        let p1b = Game::find_move(&g, |l| l == Line::new(10, 1, -10).unwrap());
        g.play(&p1b).unwrap();
        // P0: y = -x + 4（A と 4）
        let tri = Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap());
        let gained = g.play(&tri).unwrap();
        assert_eq!(gained, Q::int(8));
        assert_eq!(g.score(0), Q::int(8));
    }

    #[test]
    fn blocked_by_opponent_line() {
        let mut g = fixed(&[12, 13, 12, 13, 1, 4], &[1, 1, 1, 1, 1, 1], Rules::default());
        g.turn = 2;
        g.play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap())).unwrap();
        // P1: y = x + 1 は三角形 (0,0),(4,0),(0,4) の内部を横切る
        g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, -1).unwrap())).unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap())).unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, 1).unwrap())).unwrap();
        let gained = g.play(&Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap())).unwrap();
        assert_eq!(gained, Q::ZERO);
    }

    #[test]
    fn edges_count_option() {
        let rules = Rules { edges_count: true, ..Rules::default() };
        let mut g = fixed(&[12, 13, 12, 13, 1, 4], &[1, 1, 1, 1, 1, 1], rules);
        g.turn = 2;
        // y = 0 だけで盤面を2分割し、上下とも獲得（相手の線はまだない）
        let gained = g.play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap())).unwrap();
        assert_eq!(gained, Q::int(400));
        // 獲得済みの場所は相手も獲得できない
        let gained = g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, -1).unwrap())).unwrap();
        assert_eq!(gained, Q::ZERO);
    }

    #[test]
    fn claim_is_immediate_and_not_double_counted() {
        // P0: y = 0, x = 0, x + y = 4 で面積 8 の三角形を確定し、その後 P0 が内部に y = x を引いても二重に数えない
        let mut g = fixed(&[12, 13, 12, 13, 1, 4], &[1, 1, 10, 10, 10, 10], Rules::default());
        g.deck = vec![c(1); 20];
        g.turn = 0;
        // P0: y = 0
        assert_eq!(g.play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap())).unwrap(), Q::ZERO);
        // P1: y = 10x + 10（三角形に入らない）
        g.hands[1] = vec![c(10), c(10), c(10), c(10), c(10), c(10)];
        assert_eq!(g.play(&Game::find_move(&g, |l| l == Line::new(10, -1, -10).unwrap())).unwrap(), Q::ZERO);
        // P0: x = 0
        assert_eq!(g.play(&Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap())).unwrap(), Q::ZERO);
        // P1: y = -10x - 10（三角形に入らない）
        g.hands[1] = vec![c(10), c(10), c(10), c(10), c(10), c(10)];
        assert_eq!(g.play(&Game::find_move(&g, |l| l == Line::new(10, 1, -10).unwrap())).unwrap(), Q::ZERO);
        // P0: y = -x + 4 → 引いた瞬間に面積 8 が確定する
        let gained = g.play(&Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap())).unwrap();
        assert_eq!(gained, Q::int(8));
        assert_eq!(g.score(0), Q::int(8));
        // P1: 獲得済み三角形の内部を横切る y = x + 1 を引いても P0 のスコアは消えない
        g.hands[1] = vec![c(1), c(1), c(10), c(10), c(10), c(10)];
        assert_eq!(g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, -1).unwrap())).unwrap(), Q::ZERO);
        assert_eq!(g.score(0), Q::int(8));
        // P0: 獲得済み三角形の内部を分割する y = x を引いても二重に数えない
        g.hands[0] = vec![c(1), c(12), c(10), c(10), c(10), c(10)];
        let gained2 = g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, 0).unwrap())).unwrap();
        assert_eq!(gained2, Q::ZERO);
        assert_eq!(g.score(0), Q::int(8));
    }

    #[test]
    fn full_game_runs_to_end() {
        for seed in 0..20 {
            let mut g = Game::new(seed, (seed % 2) as u8, Rules::default());
            let mut rng = Rng::new(seed);
            while !g.is_over() {
                let moves = g.legal_moves();
                let m = moves[rng.below(moves.len())];
                g.play(&m.mv).unwrap();
            }
            assert_eq!(g.history.len(), 16);
            let total = g.score(0) + g.score(1);
            assert!(total <= Q::int(400));
        }
    }

    impl Game {
        /// テスト用: 現在の手番で指定の直線を作る手を探す
        fn find_move(g: &Game, pred: impl Fn(Line) -> bool) -> Move {
            g.legal_moves().into_iter().find(|m| pred(m.seg.line)).expect("move not found").mv
        }
    }
}
