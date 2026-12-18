use std::collections::BTreeSet;

use crate::arrangement::{bounded_faces, split_points, Face};
use crate::cards::{shuffled_deck, Card};
use crate::geom::{Line, Pt, Seg, BOARD};
use crate::rational::Q;
use crate::rng::Rng;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rules {
    pub turns: u8,
    pub hand_size: usize,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            turns: 16,
            hand_size: 6,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Form {
    Normal = 0,
    Reciprocal = 1,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Move {
    pub i: u8,
    pub j: u8,
    pub form: Form,
    pub sa: i8,
    pub sb: i8,
}

pub fn make_line(va: i64, vb: i64, form: Form, sa: i8, sb: i8) -> Option<Line> {
    let (sa, sb) = (sa as i64, sb as i64);
    match form {
        Form::Normal => Line::new(sa * va, -1, -sb * vb),
        Form::Reciprocal => {
            if va == 0 {
                None
            } else {
                Line::new(sa, -va, -sb * va * vb)
            }
        }
        Form::Swapped => Line::new(1, -sa * va, sb * vb),
    }
}

fn slope_term(va: i64, form: Form, sa: i8, var: &str) -> String {
    match form {
        Form::Reciprocal => {
            let sign = if sa < 0 { "-" } else { "" };
            if va == 1 {
                format!("{sign}{var}")
            } else {
                format!("{sign}(1/{va}){var}")
            }
        }
        _ => match sa as i64 * va {
            0 => String::new(),
            1 => var.to_string(),
            -1 => format!("-{var}"),
            k => format!("{k}{var}"),
        },
    }
}

fn format_rhs(term: String, c: i64) -> String {
    if term.is_empty() {
        format!("{c}")
    } else if c > 0 {
        format!("{term} + {c}")
    } else if c < 0 {
        format!("{term} - {}", -c)
    } else {
        term
    }
}

pub fn line_label(va: i64, vb: i64, form: Form, sa: i8, sb: i8) -> String {
    let (lhs, var) = match form {
        Form::Swapped => ("x", "y"),
        _ => ("y", "x"),
    };
    let term = slope_term(va, form, sa, var);
    let rhs = format_rhs(term, sb as i64 * vb);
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
    Play {
        player: u8,
        mv: Move,
        cards: [Card; 2],
        label: String,
        gained: Q,
    },
    Pass {
        player: u8,
    },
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

fn blocked_faces(placed: &[Placed], player: u8, own: &[Seg], faces: &[Face]) -> Vec<bool> {
    let mut blocked = vec![false; faces.len()];
    for p in placed.iter().filter(|p| p.owner != player) {
        let pts = split_points(&p.seg, own);
        for w in pts.windows(2) {
            let m = Pt::mid(&w[0], &w[1]);
            for (k, f) in faces.iter().enumerate() {
                if !blocked[k] && f.contains(&m) {
                    blocked[k] = true;
                }
            }
        }
    }
    blocked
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
        let mut g = Game {
            rules,
            deck,
            hands,
            first: first & 1,
            turn: 0,
            placed: Vec::new(),
            claims: Vec::new(),
            history: Vec::new(),
        };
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
        self.claims
            .iter()
            .filter(|c| c.owner == player)
            .fold(Q::ZERO, |a, c| a + c.face.area)
    }

    pub fn move_segment(&self, player: u8, mv: &Move) -> Result<Seg, PlayError> {
        if self.is_over() {
            return Err(PlayError::GameOver);
        }
        let hand = &self.hands[player as usize];
        let (i, j) = (mv.i as usize, mv.j as usize);
        if i == j || i >= hand.len() || j >= hand.len() {
            return Err(PlayError::BadCardIndex);
        }
        let line = make_line(hand[i].value(), hand[j].value(), mv.form, mv.sa, mv.sb)
            .ok_or(PlayError::NoSuchLine)?;
        let seg = Seg::clip(line, BOARD).ok_or(PlayError::OutOfArea)?;
        if self.placed.iter().any(|p| p.seg.line == line) {
            return Err(PlayError::DuplicateLine);
        }
        Ok(seg)
    }

    pub fn move_label(&self, player: u8, mv: &Move) -> String {
        let hand = &self.hands[player as usize];
        line_label(
            hand[mv.i as usize].value(),
            hand[mv.j as usize].value(),
            mv.form,
            mv.sa,
            mv.sb,
        )
    }

    fn collect_pair_moves(
        &self,
        player: u8,
        i: u8,
        j: u8,
        seen: &mut BTreeSet<(u8, u8, Form, Line)>,
        out: &mut Vec<LegalMove>,
    ) {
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

    pub fn legal_moves(&self) -> Vec<LegalMove> {
        if self.is_over() {
            return Vec::new();
        }
        let player = self.current();
        let n = self.hands[player as usize].len() as u8;
        let mut seen: BTreeSet<(u8, u8, Form, Line)> = BTreeSet::new();
        let mut out = Vec::new();
        for i in 0..n {
            for j in 0..n {
                if i != j {
                    self.collect_pair_moves(player, i, j, &mut seen, &mut out);
                }
            }
        }
        out
    }

    pub fn legal_lines(&self) -> Vec<LegalMove> {
        let mut seen: BTreeSet<Line> = BTreeSet::new();
        self.legal_moves()
            .into_iter()
            .filter(|m| seen.insert(m.seg.line))
            .collect()
    }

    pub fn new_claims_with(&self, player: u8, seg: &Seg) -> Vec<Face> {
        let mut own: Vec<Seg> = self
            .placed
            .iter()
            .filter(|p| p.owner == player)
            .map(|p| p.seg)
            .collect();
        if own.iter().filter(|s| s.intersect(seg).is_some()).count() < 2 {
            return Vec::new();
        }
        own.push(*seg);
        let faces = bounded_faces(&own);
        if faces.is_empty() {
            return faces;
        }
        let blocked = blocked_faces(&self.placed, player, &own, &faces);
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
        self.new_claims_with(player, seg)
            .iter()
            .fold(Q::ZERO, |a, f| a + f.area)
    }

    pub fn play(&mut self, mv: &Move) -> Result<Q, PlayError> {
        let player = self.current();
        let seg = self.move_segment(player, mv)?;
        let label = self.move_label(player, mv);
        let faces = self.new_claims_with(player, &seg);
        let gained = faces.iter().fold(Q::ZERO, |a, f| a + f.area);
        for face in faces {
            self.claims.push(Claim {
                owner: player,
                face,
                turn: self.turn,
            });
        }
        self.placed.push(Placed {
            owner: player,
            seg,
            label: label.clone(),
            turn: self.turn,
        });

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
        self.history.push(Action::Play {
            player,
            mv: *mv,
            cards,
            label,
            gained,
        });
        self.turn += 1;
        self.skip_forced_passes();
        Ok(gained)
    }

    fn skip_forced_passes(&mut self) {
        while !self.is_over() && self.legal_moves().is_empty() {
            self.history.push(Action::Pass {
                player: self.current(),
            });
            self.turn += 1;
        }
    }

    pub fn determinize(&self, viewer: u8, rng: &mut Rng) -> Game {
        let mut g = self.clone();
        let opp = (1 - viewer) as usize;
        let mut unseen: Vec<Card> = g.deck.drain(..).collect();
        unseen.extend(g.hands[opp].drain(..));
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

    fn c(rank: u8) -> Card {
        Card { rank, suit: 0 }
    }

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
        let l = make_line(8, 5, Form::Normal, 1, 1).unwrap();
        assert!(l.contains(&Pt::int(0, 5)) && l.contains(&Pt::int(1, 13)));
        let l = make_line(8, 5, Form::Reciprocal, -1, 1).unwrap();
        assert!(l.contains(&Pt::int(8, 4)) && l.contains(&Pt::int(0, 5)));
        let l = make_line(8, 5, Form::Swapped, 1, -1).unwrap();
        assert!(l.contains(&Pt::int(3, 1)) && l.contains(&Pt::int(-5, 0)));
        assert!(make_line(0, 5, Form::Reciprocal, 1, 1).is_none());
    }

    #[test]
    fn opening_uses_full_board() {
        let mut g = fixed(&[1, 2, 3, 4, 5, 6], &[1, 2, 3, 4, 5, 6], Rules::default());
        let mv = Move {
            i: 0,
            j: 2,
            form: Form::Normal,
            sa: -1,
            sb: 1,
        };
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
        g.first = 1;
        g.play(&Move {
            i: 0,
            j: 1,
            form: Form::Normal,
            sa: 1,
            sb: 1,
        })
        .unwrap();
        let r = g.play(&Move {
            i: 0,
            j: 1,
            form: Form::Swapped,
            sa: 1,
            sb: 1,
        });
        assert_eq!(r, Err(PlayError::DuplicateLine));
    }

    #[test]
    fn claim_triangle_and_blocking() {
        let mut g = fixed(
            &[12, 13, 12, 13, 1, 4],
            &[10, 10, 10, 10, 10, 10],
            Rules::default(),
        );
        g.turn = 2;
        g.rules.turns = 16;
        g.play(&Move {
            i: 0,
            j: 1,
            form: Form::Normal,
            sa: 1,
            sb: 1,
        })
        .unwrap();
        let p1 = Game::find_move(&g, |l| l == Line::new(10, -1, -10).unwrap());
        g.play(&p1).unwrap();
        let x0 = Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap());
        g.play(&x0).unwrap();
        let p1b = Game::find_move(&g, |l| l == Line::new(10, 1, -10).unwrap());
        g.play(&p1b).unwrap();
        let tri = Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap());
        let gained = g.play(&tri).unwrap();
        assert_eq!(gained, Q::int(8));
        assert_eq!(g.score(0), Q::int(8));
    }

    #[test]
    fn blocked_by_opponent_line() {
        let mut g = fixed(
            &[12, 13, 12, 13, 1, 4],
            &[1, 1, 1, 1, 1, 1],
            Rules::default(),
        );
        g.turn = 2;
        g.play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap()))
            .unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, -1).unwrap()))
            .unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap()))
            .unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, 1).unwrap()))
            .unwrap();
        let gained = g
            .play(&Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap()))
            .unwrap();
        assert_eq!(gained, Q::ZERO);
    }

    #[test]
    fn claim_is_immediate_and_not_double_counted() {
        let mut g = fixed(
            &[12, 13, 12, 13, 1, 4],
            &[1, 1, 10, 10, 10, 10],
            Rules::default(),
        );
        g.deck = vec![c(1); 20];
        g.turn = 0;
        assert_eq!(
            g.play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap()))
                .unwrap(),
            Q::ZERO
        );
        g.hands[1] = vec![c(10), c(10), c(10), c(10), c(10), c(10)];
        assert_eq!(
            g.play(&Game::find_move(&g, |l| l == Line::new(10, -1, -10).unwrap()))
                .unwrap(),
            Q::ZERO
        );
        assert_eq!(
            g.play(&Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap()))
                .unwrap(),
            Q::ZERO
        );
        g.hands[1] = vec![c(10), c(10), c(10), c(10), c(10), c(10)];
        assert_eq!(
            g.play(&Game::find_move(&g, |l| l == Line::new(10, 1, -10).unwrap()))
                .unwrap(),
            Q::ZERO
        );
        let gained = g
            .play(&Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap()))
            .unwrap();
        assert_eq!(gained, Q::int(8));
        assert_eq!(g.score(0), Q::int(8));
        g.hands[1] = vec![c(1), c(1), c(10), c(10), c(10), c(10)];
        assert_eq!(
            g.play(&Game::find_move(&g, |l| l == Line::new(1, -1, -1).unwrap()))
                .unwrap(),
            Q::ZERO
        );
        assert_eq!(g.score(0), Q::int(8));
        g.hands[0] = vec![c(1), c(12), c(10), c(10), c(10), c(10)];
        let gained2 = g
            .play(&Game::find_move(&g, |l| l == Line::new(1, -1, 0).unwrap()))
            .unwrap();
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

    #[test]
    fn play_error_variants() {
        let mut g = fixed(&[12, 5, 1, 2, 3, 4], &[1, 2, 3, 4, 5, 6], Rules::default());
        assert_eq!(
            g.play(&Move {
                i: 0,
                j: 0,
                form: Form::Normal,
                sa: 1,
                sb: 1
            }),
            Err(PlayError::BadCardIndex)
        );
        assert_eq!(
            g.play(&Move {
                i: 0,
                j: 6,
                form: Form::Normal,
                sa: 1,
                sb: 1
            }),
            Err(PlayError::BadCardIndex)
        );
        assert_eq!(
            g.play(&Move {
                i: 0,
                j: 1,
                form: Form::Reciprocal,
                sa: 1,
                sb: 1
            }),
            Err(PlayError::NoSuchLine)
        );
        let mut g_out = fixed(&[12, 10, 1, 2, 3, 4], &[1, 2, 3, 4, 5, 6], Rules::default());
        assert_eq!(
            g_out.play(&Move {
                i: 0,
                j: 1,
                form: Form::Normal,
                sa: 1,
                sb: 1
            }),
            Err(PlayError::OutOfArea)
        );
        g.rules.turns = 0;
        assert_eq!(
            g.play(&Move {
                i: 2,
                j: 3,
                form: Form::Normal,
                sa: 1,
                sb: 1
            }),
            Err(PlayError::GameOver)
        );
        assert!(g.legal_moves().is_empty());
    }

    #[test]
    fn edge_and_vertex_contact_does_not_block() {
        let mut g = fixed(
            &[12, 13, 12, 13, 1, 4],
            &[4, 12, 10, 10, 10, 10],
            Rules::default(),
        );
        g.turn = 2;
        g.play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap()))
            .unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, 0, 4).unwrap()))
            .unwrap();
        g.play(&Game::find_move(&g, |l| l == Line::new(1, 0, 0).unwrap()))
            .unwrap();
        g.hands[1] = vec![c(10), c(10), c(10), c(10), c(10), c(10)];
        g.play(&Game::find_move(&g, |l| {
            l == Line::new(10, 1, -10).unwrap()
        }))
        .unwrap();
        let gained = g
            .play(&Game::find_move(&g, |l| l == Line::new(1, 1, 4).unwrap()))
            .unwrap();
        assert_eq!(gained, Q::int(8));
    }

    #[test]
    fn board_edges_never_close_region() {
        let mut g = fixed(&[12, 13, 1, 2, 3, 4], &[1, 2, 3, 4, 5, 6], Rules::default());
        let gained = g
            .play(&Game::find_move(&g, |l| l == Line::new(0, 1, 0).unwrap()))
            .unwrap();
        assert_eq!(gained, Q::ZERO);
    }

    #[test]
    fn forced_pass_when_no_legal_moves() {
        let mut g = Game {
            rules: Rules {
                turns: 3,
                hand_size: 2,
            },
            deck: Vec::new(),
            hands: [vec![c(12), c(13)], vec![c(12), c(13)]],
            first: 0,
            turn: 0,
            placed: vec![
                Placed {
                    owner: 0,
                    seg: Seg::clip(Line::new(0, 1, 0).unwrap(), BOARD).unwrap(),
                    label: "y = 0".into(),
                    turn: 0,
                },
                Placed {
                    owner: 1,
                    seg: Seg::clip(Line::new(1, 0, 0).unwrap(), BOARD).unwrap(),
                    label: "x = 0".into(),
                    turn: 1,
                },
            ],
            claims: Vec::new(),
            history: Vec::new(),
        };
        g.skip_forced_passes();
        assert!(g.is_over());
        assert_eq!(g.history.len(), 3);
        assert!(matches!(g.history[0], Action::Pass { player: 0 }));
    }

    #[test]
    fn form_and_label_edge_cases() {
        assert_eq!(Form::from_u8(0), Some(Form::Normal));
        assert_eq!(Form::from_u8(1), Some(Form::Reciprocal));
        assert_eq!(Form::from_u8(2), Some(Form::Swapped));
        assert_eq!(Form::from_u8(3), None);
        assert_eq!(line_label(1, 2, Form::Reciprocal, 1, 1), "y = x + 2");
        assert_eq!(line_label(2, 0, Form::Reciprocal, -1, 1), "y = -(1/2)x");
        assert_eq!(line_label(1, 3, Form::Normal, 1, -1), "y = x - 3");
        assert_eq!(line_label(2, 0, Form::Normal, 1, 1), "y = 2x");
    }

    impl Game {
        fn find_move(g: &Game, pred: impl Fn(Line) -> bool) -> Move {
            g.legal_moves()
                .into_iter()
                .find(|m| pred(m.seg.line))
                .expect("move not found")
                .mv
        }
    }
}
