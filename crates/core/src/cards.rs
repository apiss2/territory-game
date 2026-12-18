//! トランプ（ジョーカーなし52枚）

use crate::rng::Rng;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Card {
    /// 1 = A, 11 = J, 12 = Q, 13 = K
    pub rank: u8,
    /// 0..4（♠♥♦♣）
    pub suit: u8,
}

impl Card {
    /// 係数として使う値。A と J は 1、Q と K は 0
    pub fn value(&self) -> i64 {
        match self.rank {
            1 | 11 => 1,
            12 | 13 => 0,
            r => r as i64,
        }
    }

    pub fn rank_label(&self) -> &'static str {
        ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"][(self.rank - 1) as usize]
    }

    pub fn suit_label(&self) -> &'static str {
        ["♠", "♥", "♦", "♣"][self.suit as usize]
    }
}

pub fn full_deck() -> Vec<Card> {
    let mut v = Vec::with_capacity(52);
    for suit in 0..4 {
        for rank in 1..=13 {
            v.push(Card { rank, suit });
        }
    }
    v
}

pub fn shuffled_deck(rng: &mut Rng) -> Vec<Card> {
    let mut d = full_deck();
    rng.shuffle(&mut d);
    d
}
