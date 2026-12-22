use std::collections::BTreeSet;

use crate::arrangement::{bounded_faces, split_points, Face};
use crate::cards::{shuffled_deck, Card};
use crate::geom::{Line, Pt, Seg};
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
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Move {
    pub i: u8,
    pub j: u8,
    pub form: Form,
    pub sa: i8,
    pub sb: i8,
}

#[derive(Clone, Copy, Debug)]
pub struct Equation {
    pub form: Form,
    pub a: i64,
    pub b: i64,
    pub sa: i8,
    pub sb: i8,
}

impl Equation {
    pub fn line(&self) -> Option<Line> {
        let Equation { form, a, b, .. } = *self;
        let (sa, sb) = (self.sa as i64, self.sb as i64);
        match form {
            Form::Normal => Line::new(sa * a, -1, -sb * b),
            Form::Reciprocal if a == 0 => None,
            Form::Reciprocal => Line::new(sa, -a, -sb * a * b),
            Form::Swapped => Line::new(1, -sa * a, sb * b),
        }
    }

    pub fn label(&self) -> String {
        let (lhs, var) = match self.form {
            Form::Swapped => ("x", "y"),
            _ => ("y", "x"),
        };
        let term = match (self.form, self.sa as i64 * self.a) {
            (_, 0) => String::new(),
            (_, 1) => var.into(),
            (_, -1) => format!("-{var}"),
            (Form::Reciprocal, k) if k < 0 => format!("-(1/{}){var}", self.a),
            (Form::Reciprocal, k) => format!("(1/{k}){var}"),
            (_, k) => format!("{k}{var}"),
        };
        match self.sb as i64 * self.b {
            c if term.is_empty() => format!("{lhs} = {c}"),
            0 => format!("{lhs} = {term}"),
            c if c < 0 => format!("{lhs} = {term} - {}", -c),
            c => format!("{lhs} = {term} + {c}"),
        }
    }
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

fn total_area<'a>(faces: impl IntoIterator<Item = &'a Face>) -> Q {
    faces.into_iter().fold(Q::ZERO, |sum, f| sum + f.area)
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
        let own = self.claims.iter().filter(|c| c.owner == player);
        total_area(own.map(|c| &c.face))
    }

    pub fn equation(&self, player: u8, mv: &Move) -> Option<Equation> {
        let hand = &self.hands[player as usize];
        let value = |k: u8| hand.get(k as usize).map(Card::value);
        let Move { i, j, form, sa, sb } = *mv;
        let (a, b) = value(i).zip(value(j)).filter(|_| i != j)?;
        Some(Equation { form, a, b, sa, sb })
    }

    fn move_segment(&self, player: u8, mv: &Move) -> Result<Seg, PlayError> {
        if self.is_over() {
            return Err(PlayError::GameOver);
        }
        let equation = self.equation(player, mv).ok_or(PlayError::BadCardIndex)?;
        let line = equation.line().ok_or(PlayError::NoSuchLine)?;
        let seg = Seg::clip(line).ok_or(PlayError::OutOfArea)?;
        if self.placed.iter().any(|p| p.seg.line == line) {
            return Err(PlayError::DuplicateLine);
        }
        Ok(seg)
    }

    pub fn legal_moves(&self) -> Vec<LegalMove> {
        let player = self.current();
        let n = self.hands[player as usize].len() as u8;
        let pairs = (0..n).flat_map(|i| (0..n).map(move |j| (i, j)));
        let mut out: Vec<LegalMove> = Vec::new();
        for ((i, j), form) in pairs.flat_map(|pair| Form::ALL.map(|form| (pair, form))) {
            let group = out.len();
            for (sa, sb) in [(1, 1), (1, -1), (-1, 1), (-1, -1)] {
                let mv = Move { i, j, form, sa, sb };
                if let Ok(seg) = self.move_segment(player, &mv) {
                    if out[group..].iter().all(|m| m.seg.line != seg.line) {
                        out.push(LegalMove { mv, seg });
                    }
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

    fn new_claims_with(&self, player: u8, seg: &Seg) -> Vec<Face> {
        let (own, others): (Vec<&Placed>, Vec<&Placed>) =
            self.placed.iter().partition(|p| p.owner == player);
        let mut own: Vec<Seg> = own.iter().map(|p| p.seg).collect();
        if own.iter().filter(|s| s.intersect(seg).is_some()).count() < 2 {
            return Vec::new();
        }
        own.push(*seg);
        let mut barriers: Vec<Pt> = Vec::new();
        for p in others {
            let pieces = split_points(&p.seg, &own);
            barriers.extend(pieces.windows(2).map(|w| Pt::mid(&w[0], &w[1])));
        }
        let mut faces = bounded_faces(&own);
        faces.retain(|f| {
            let inside = f.interior_point();
            !barriers.iter().any(|m| f.contains(m))
                && !self.claims.iter().any(|c| c.face.contains(&inside))
        });
        faces
    }

    pub fn gain_with(&self, player: u8, seg: &Seg) -> Q {
        total_area(&self.new_claims_with(player, seg))
    }

    pub fn play(&mut self, mv: &Move) -> Result<Q, PlayError> {
        let player = self.current();
        let seg = self.move_segment(player, mv)?;
        let label = self.equation(player, mv).unwrap().label();
        let faces = self.new_claims_with(player, &seg);
        let gained = total_area(&faces);
        let turn = self.turn;
        self.claims.extend(faces.into_iter().map(|face| Claim {
            owner: player,
            face,
            turn,
        }));
        self.placed.push(Placed {
            owner: player,
            seg,
            label: label.clone(),
            turn,
        });

        let hand = &mut self.hands[player as usize];
        let (i, j) = (mv.i as usize, mv.j as usize);
        let cards = [hand[i], hand[j]];
        hand.remove(i.max(j));
        hand.remove(i.min(j));
        hand.extend((0..2).filter_map(|_| self.deck.pop()));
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
        let mut unseen = [g.deck, std::mem::take(&mut g.hands[opp])].concat();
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

    fn c(rank: u8) -> Card {
        Card { rank, suit: 0 }
    }

    fn mv(i: u8, j: u8, form: Form, sa: i8, sb: i8) -> Move {
        Move { i, j, form, sa, sb }
    }

    fn eq(form: Form, a: i64, b: i64, sa: i8, sb: i8) -> Equation {
        Equation { form, a, b, sa, sb }
    }

    fn on(l: &Line, p: &Pt) -> bool {
        Q::int(l.a) * p.x + Q::int(l.b) * p.y == Q::int(l.c)
    }

    fn draw(g: &mut Game, a: i64, b: i64, c: i64) -> Q {
        let line = Line::new(a, b, c).unwrap();
        let found = g.legal_moves().into_iter().find(|m| m.seg.line == line);
        g.play(&found.expect("move not found").mv).unwrap()
    }

    fn fixed(h0: &[u8], h1: &[u8], rules: Rules) -> Game {
        let mut g = Game::new(1, 0, rules);
        g.hands[0] = h0.iter().map(|&r| c(r)).collect();
        g.hands[1] = h1.iter().map(|&r| c(r)).collect();
        g
    }

    #[test]
    fn labels() {
        assert_eq!(eq(Form::Normal, 8, 5, 1, 1).label(), "y = 8x + 5");
        assert_eq!(eq(Form::Reciprocal, 8, 5, -1, 1).label(), "y = -(1/8)x + 5");
        assert_eq!(eq(Form::Swapped, 8, 5, 1, -1).label(), "x = 8y - 5");
        assert_eq!(eq(Form::Normal, 0, 5, 1, -1).label(), "y = -5");
        assert_eq!(eq(Form::Normal, 1, 0, -1, 1).label(), "y = -x");
        assert_eq!(eq(Form::Swapped, 0, 0, 1, 1).label(), "x = 0");
    }

    #[test]
    fn lines_match_forms() {
        let l = eq(Form::Normal, 8, 5, 1, 1).line().unwrap();
        assert!(on(&l, &Pt::int(0, 5)) && on(&l, &Pt::int(1, 13)));
        let l = eq(Form::Reciprocal, 8, 5, -1, 1).line().unwrap();
        assert!(on(&l, &Pt::int(8, 4)) && on(&l, &Pt::int(0, 5)));
        let l = eq(Form::Swapped, 8, 5, 1, -1).line().unwrap();
        assert!(on(&l, &Pt::int(3, 1)) && on(&l, &Pt::int(-5, 0)));
        assert!(eq(Form::Reciprocal, 0, 5, 1, 1).line().is_none());
    }

    #[test]
    fn opening_uses_full_board() {
        let mut g = fixed(&[1, 2, 3, 4, 5, 6], &[1, 2, 3, 4, 5, 6], Rules::default());
        let mv = mv(0, 2, Form::Normal, -1, 1);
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
        g.play(&mv(0, 1, Form::Normal, 1, 1)).unwrap();
        let r = g.play(&mv(0, 1, Form::Swapped, 1, 1));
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
        g.play(&mv(0, 1, Form::Normal, 1, 1)).unwrap();
        draw(&mut g, 10, -1, -10);
        draw(&mut g, 1, 0, 0);
        draw(&mut g, 10, 1, -10);
        let gained = draw(&mut g, 1, 1, 4);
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
        draw(&mut g, 0, 1, 0);
        draw(&mut g, 1, -1, -1);
        draw(&mut g, 1, 0, 0);
        draw(&mut g, 1, -1, 1);
        let gained = draw(&mut g, 1, 1, 4);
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
        assert_eq!(draw(&mut g, 0, 1, 0), Q::ZERO);
        g.hands[1] = vec![c(10); 6];
        assert_eq!(draw(&mut g, 10, -1, -10), Q::ZERO);
        assert_eq!(draw(&mut g, 1, 0, 0), Q::ZERO);
        g.hands[1] = vec![c(10); 6];
        assert_eq!(draw(&mut g, 10, 1, -10), Q::ZERO);
        let gained = draw(&mut g, 1, 1, 4);
        assert_eq!(gained, Q::int(8));
        assert_eq!(g.score(0), Q::int(8));
        g.hands[1] = vec![c(1), c(1), c(10), c(10), c(10), c(10)];
        assert_eq!(draw(&mut g, 1, -1, -1), Q::ZERO);
        assert_eq!(g.score(0), Q::int(8));
        g.hands[0] = vec![c(1), c(12), c(10), c(10), c(10), c(10)];
        let gained2 = draw(&mut g, 1, -1, 0);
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
            g.play(&mv(0, 0, Form::Normal, 1, 1)),
            Err(PlayError::BadCardIndex)
        );
        assert_eq!(
            g.play(&mv(0, 6, Form::Normal, 1, 1)),
            Err(PlayError::BadCardIndex)
        );
        assert_eq!(
            g.play(&mv(0, 1, Form::Reciprocal, 1, 1)),
            Err(PlayError::NoSuchLine)
        );
        let mut g_out = fixed(&[12, 10, 1, 2, 3, 4], &[1, 2, 3, 4, 5, 6], Rules::default());
        assert_eq!(
            g_out.play(&mv(0, 1, Form::Normal, 1, 1)),
            Err(PlayError::OutOfArea)
        );
        g.rules.turns = 0;
        assert_eq!(
            g.play(&mv(2, 3, Form::Normal, 1, 1)),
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
        draw(&mut g, 0, 1, 0);
        draw(&mut g, 1, 0, 4);
        draw(&mut g, 1, 0, 0);
        g.hands[1] = vec![c(10); 6];
        draw(&mut g, 10, 1, -10);
        let gained = draw(&mut g, 1, 1, 4);
        assert_eq!(gained, Q::int(8));
    }

    #[test]
    fn board_edges_never_close_region() {
        let mut g = fixed(&[12, 13, 1, 2, 3, 4], &[1, 2, 3, 4, 5, 6], Rules::default());
        let gained = draw(&mut g, 0, 1, 0);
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
                    seg: Seg::clip(Line::new(0, 1, 0).unwrap()).unwrap(),
                    label: "y = 0".into(),
                    turn: 0,
                },
                Placed {
                    owner: 1,
                    seg: Seg::clip(Line::new(1, 0, 0).unwrap()).unwrap(),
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
    fn label_edge_cases() {
        assert_eq!(eq(Form::Reciprocal, 1, 2, 1, 1).label(), "y = x + 2");
        assert_eq!(eq(Form::Reciprocal, 2, 0, -1, 1).label(), "y = -(1/2)x");
        assert_eq!(eq(Form::Normal, 1, 3, 1, -1).label(), "y = x - 3");
        assert_eq!(eq(Form::Normal, 2, 0, 1, 1).label(), "y = 2x");
    }
}
