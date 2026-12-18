//! 1次関数陣取りゲームのコア。外部 crate に依存しない。

pub mod arrangement;
pub mod cards;
pub mod game;
pub mod geom;
pub mod rational;
pub mod rng;

pub use cards::Card;
pub use game::{Action, Claim, Form, Game, LegalMove, Move, Placed, PlayError, Rules};
pub use geom::{Line, Pt, Seg};
pub use rational::Q;
pub use rng::Rng;
