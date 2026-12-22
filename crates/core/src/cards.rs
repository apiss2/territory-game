use crate::rng::Rng;

const RANKS: [&str; 13] = [
    "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K",
];
const SUITS: [&str; 4] = ["♠", "♥", "♦", "♣"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Card {
    pub rank: u8,
    pub suit: u8,
}

impl Card {
    pub fn value(&self) -> i64 {
        match self.rank {
            1 | 11 => 1,
            12 | 13 => 0,
            r => r as i64,
        }
    }

    pub fn rank_label(&self) -> &'static str {
        RANKS[self.rank as usize - 1]
    }

    pub fn suit_label(&self) -> &'static str {
        SUITS[self.suit as usize]
    }
}

pub fn shuffled_deck(rng: &mut Rng) -> Vec<Card> {
    let suits = 0..SUITS.len() as u8;
    let mut deck: Vec<Card> = suits
        .flat_map(|suit| (1..=RANKS.len() as u8).map(move |rank| Card { rank, suit }))
        .collect();
    rng.shuffle(&mut deck);
    deck
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn deck_has_52_unique_cards() {
        let d = shuffled_deck(&mut Rng::new(1));
        assert_eq!(d.len(), 52);
        let set: BTreeSet<(u8, u8)> = d.iter().map(|c| (c.suit, c.rank)).collect();
        assert_eq!(set.len(), 52);
    }

    #[test]
    fn card_values_and_labels() {
        assert_eq!(Card { rank: 1, suit: 0 }.value(), 1);
        assert_eq!(Card { rank: 10, suit: 1 }.value(), 10);
        assert_eq!(Card { rank: 11, suit: 2 }.value(), 1);
        assert_eq!(Card { rank: 12, suit: 3 }.value(), 0);
        assert_eq!(Card { rank: 13, suit: 0 }.value(), 0);
        assert_eq!(Card { rank: 1, suit: 0 }.rank_label(), "A");
        assert_eq!(Card { rank: 13, suit: 3 }.rank_label(), "K");
        assert_eq!(Card { rank: 1, suit: 0 }.suit_label(), "♠");
        assert_eq!(Card { rank: 1, suit: 3 }.suit_label(), "♣");
        let mut r1 = Rng::new(5);
        let mut r2 = Rng::new(5);
        assert_eq!(shuffled_deck(&mut r1), shuffled_deck(&mut r2));
    }
}
