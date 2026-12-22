use tg_core::game::Action;
use tg_core::{Form, Game, Move, Rng, Rules};

use crate::Session;

const TAG: &str = "tg1";

fn sign_char(s: i8) -> char {
    if s < 0 {
        '-'
    } else {
        '+'
    }
}

fn encode_move(mv: &Move) -> String {
    format!(
        "{}{}{}{}{}",
        mv.i,
        mv.j,
        mv.form as u8,
        sign_char(mv.sa),
        sign_char(mv.sb)
    )
}

fn digit(b: u8) -> Option<u8> {
    b.is_ascii_digit().then(|| b - b'0')
}

fn sign(b: u8) -> Option<i8> {
    match b {
        b'+' => Some(1),
        b'-' => Some(-1),
        _ => None,
    }
}

fn decode_move(chunk: &[u8]) -> Option<Move> {
    let [i, j, form, sa, sb] = chunk else {
        return None;
    };
    Some(Move {
        i: digit(*i)?,
        j: digit(*j)?,
        form: Form::from_u8(digit(*form)?)?,
        sa: sign(*sa)?,
        sb: sign(*sb)?,
    })
}

fn decode_first(s: &str) -> Option<u8> {
    match s {
        "0" => Some(0),
        "1" => Some(1),
        _ => None,
    }
}

fn decode(text: &str) -> Option<Session> {
    let parts: Vec<&str> = text.split(':').collect();
    let [TAG, seed, first, ai, moves] = parts[..] else {
        return None;
    };
    let seed = u64::from_str_radix(seed, 16).ok()?;
    let ai_state = u64::from_str_radix(ai, 16).ok()?;
    let mut game = Game::new(seed, decode_first(first)?, Rules::default());
    for chunk in moves.as_bytes().chunks(5) {
        game.play(&decode_move(chunk)?).ok()?;
    }
    Some(Session {
        game,
        seed,
        ai_rng: Rng::from_state(ai_state),
    })
}

impl Session {
    pub fn export_snapshot(&self) -> String {
        let moves: String = self
            .game
            .history
            .iter()
            .filter_map(|a| match a {
                Action::Play { mv, .. } => Some(encode_move(mv)),
                Action::Pass { .. } => None,
            })
            .collect();
        format!(
            "{TAG}:{:x}:{}:{:x}:{moves}",
            self.seed,
            self.game.first,
            self.ai_rng.state()
        )
    }

    pub fn import_snapshot(text: &str) -> Result<Session, String> {
        decode(text).ok_or_else(|| "bad_snapshot".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_every_position_and_continues_identically() {
        for seed in [0, 42, u64::MAX] {
            let mut original = Session::new(seed, (seed % 2) as u8);
            loop {
                let text = original.export_snapshot();
                let mut restored = Session::import_snapshot(&text).unwrap();
                for viewer in [0, 1] {
                    assert_eq!(
                        restored.state_json_for(viewer),
                        original.state_json_for(viewer)
                    );
                }
                assert_eq!(restored.export_snapshot(), text);
                if original.game.is_over() {
                    break;
                }
                assert_eq!(restored.cpu(0), original.cpu(0));
            }
        }
    }

    #[test]
    fn rejects_malformed_snapshots() {
        let good = "tg1:2a:0:7:";
        assert!(Session::import_snapshot(good).is_ok());
        for bad in [
            "",
            "tg1",
            "tg2:2a:0:7:",
            "tg1:zz:0:7:",
            "tg1:2a:2:7:",
            "tg1:2a:x:7:",
            "tg1:2a:0:zz:",
            "tg1:2a:0:7::",
            "tg1:2a:0:7:010+",
            "tg1:2a:0:7:x10++",
            "tg1:2a:0:7:0x0++",
            "tg1:2a:0:7:013++",
            "tg1:2a:0:7:01x++",
            "tg1:2a:0:7:010*+",
            "tg1:2a:0:7:010+*",
            "tg1:2a:0:7:000++",
            "tg1:2a:0:7:090++",
            "tg1:2a:0:7:あ+",
        ] {
            assert_eq!(
                Session::import_snapshot(bad).err().as_deref(),
                Some("bad_snapshot"),
                "{bad}"
            );
        }
    }

    #[test]
    fn rejects_moves_beyond_the_end() {
        let mut s = Session::new(3, 0);
        while !s.game.is_over() {
            s.play(0).unwrap();
        }
        let extended = format!("{}010++", s.export_snapshot());
        assert!(Session::import_snapshot(&extended).is_err());
    }
}
