use tg_core::{Action, Form, Game, Move, Rng, Rules};

use crate::Session;

const TAG: &str = "tg1";
const MOVE_LEN: usize = 5;

fn encode_move(Move { i, j, form, sa, sb }: &Move) -> String {
    let sign = |s: &i8| if *s < 0 { '-' } else { '+' };
    format!("{i}{j}{}{}{}", *form as u8, sign(sa), sign(sb))
}

fn decode_move(chunk: &[u8]) -> Option<Move> {
    let digit = |b: u8| b.is_ascii_digit().then(|| b - b'0');
    let sign = |b: u8| match b {
        b'+' => Some(1),
        b'-' => Some(-1),
        _ => None,
    };
    let &[i, j, form, sa, sb] = chunk else {
        return None;
    };
    Some(Move {
        i: digit(i)?,
        j: digit(j)?,
        form: *Form::ALL.get(digit(form)? as usize)?,
        sa: sign(sa)?,
        sb: sign(sb)?,
    })
}

fn decode(text: &str) -> Option<Session> {
    let parts: Vec<&str> = text.split(':').collect();
    let [TAG, seed, first @ ("0" | "1"), ai, moves] = parts[..] else {
        return None;
    };
    let hex = |s| u64::from_str_radix(s, 16).ok();
    let (seed, ai_rng) = (hex(seed)?, Rng::from_state(hex(ai)?));
    let mut game = Game::new(seed, (first == "1").into(), Rules::default());
    for chunk in moves.as_bytes().chunks(MOVE_LEN) {
        game.play(&decode_move(chunk)?).ok()?;
    }
    Some(Session { game, seed, ai_rng })
}

impl Session {
    pub fn export(&self) -> String {
        let moves = self.game.history.iter().filter_map(|a| match a {
            Action::Play { mv, .. } => Some(encode_move(mv)),
            Action::Pass { .. } => None,
        });
        let (seed, first, ai) = (self.seed, self.game.first, self.ai_rng.state());
        format!(
            "{TAG}:{seed:x}:{first}:{ai:x}:{}",
            moves.collect::<String>()
        )
    }

    pub fn import(text: &str) -> Result<Session, String> {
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
                let text = original.export();
                let mut restored = Session::import(&text).unwrap();
                for viewer in [0, 1] {
                    assert_eq!(
                        restored.state_json_for(viewer),
                        original.state_json_for(viewer)
                    );
                }
                assert_eq!(restored.export(), text);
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
        assert!(Session::import(good).is_ok());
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
                Session::import(bad).err().as_deref(),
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
        let extended = format!("{}010++", s.export());
        assert!(Session::import(&extended).is_err());
    }
}
