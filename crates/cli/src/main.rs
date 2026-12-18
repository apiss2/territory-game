use std::io::{self, BufRead, Write};
use std::time::Instant;

use tg_engine::{error_json, Session};

fn handle_bridge_command(session: &mut Option<Session>, line: &str) -> Option<String> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    let num = |k: usize| parts.get(k).and_then(|s| s.parse::<u64>().ok());
    let out = match parts.first().copied() {
        Some("new") => match (num(1), num(2)) {
            (Some(seed), Some(first)) => {
                let s = Session::new(seed, first as u8);
                let j = s.state_json();
                *session = Some(s);
                j
            }
            _ => error_json("usage: new <seed> <first>"),
        },
        Some("state") => session
            .as_ref()
            .map(|s| s.state_json())
            .unwrap_or_else(|| error_json("no game")),
        Some("play") => match (session.as_mut(), num(1)) {
            (Some(s), Some(id)) => s.play_json(id as usize),
            _ => error_json("usage: play <id>"),
        },
        Some("cpu") => match (session.as_mut(), num(1)) {
            (Some(s), Some(level)) => s.cpu_json(level as u8),
            _ => error_json("usage: cpu <level>"),
        },
        Some("quit") => return None,
        _ => error_json("unknown command"),
    };
    Some(out)
}

fn bridge() {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    let mut session: Option<Session> = None;
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let Some(out) = handle_bridge_command(&mut session, &line) else {
            break;
        };
        let _ = writeln!(stdout, "{out}");
        let _ = stdout.flush();
    }
}

fn run_selfplay_game(g: u64, levels: [u8; 2]) -> ([f64; 2], u128, u128, u32) {
    let first = (g % 2) as u8;
    let mut s = Session::new(1000 + g, first);
    let mut max_ms = 0u128;
    let mut total_ms = 0u128;
    let mut cpu_moves = 0u32;
    while !s.game.is_over() {
        let p = s.game.current() as usize;
        let t = Instant::now();
        s.cpu(levels[p]).expect("cpu move");
        let ms = t.elapsed().as_millis();
        max_ms = max_ms.max(ms);
        total_ms += ms;
        cpu_moves += 1;
    }
    (
        [s.game.score(0).to_f64(), s.game.score(1).to_f64()],
        total_ms,
        max_ms,
        cpu_moves,
    )
}

fn selfplay(games: u64, a: u8, b: u8) {
    let mut wins = [0u32; 2];
    let mut draws = 0u32;
    let mut area = [0f64; 2];
    let mut max_ms = 0u128;
    let mut total_ms = 0u128;
    let mut cpu_moves = 0u32;
    for g in 0..games {
        let (scores, t_ms, m_ms, moves) = run_selfplay_game(g, [a, b]);
        area[0] += scores[0];
        area[1] += scores[1];
        total_ms += t_ms;
        max_ms = max_ms.max(m_ms);
        cpu_moves += moves;
        if scores[0] > scores[1] {
            wins[0] += 1;
        } else if scores[1] > scores[0] {
            wins[1] += 1;
        } else {
            draws += 1;
        }
    }
    println!(
        "A(level {a}) wins {} / B(level {b}) wins {} / draws {draws}  avg area A {:.2} B {:.2}  move time avg {:.1}ms max {}ms",
        wins[0],
        wins[1],
        area[0] / games as f64,
        area[1] / games as f64,
        total_ms as f64 / cpu_moves.max(1) as f64,
        max_ms
    );
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(|s| s.as_str()) {
        Some("bridge") => bridge(),
        Some("selfplay") => {
            let n = |k: usize, d: u64| args.get(k).and_then(|s| s.parse().ok()).unwrap_or(d);
            selfplay(n(2, 20), n(3, 1) as u8, n(4, 0) as u8);
        }
        _ => eprintln!("usage: tg bridge | tg selfplay <games> <levelA> <levelB>"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridge_command_lifecycle() {
        let mut s = None;
        assert!(handle_bridge_command(&mut s, "state")
            .unwrap()
            .contains("\"error\":"));
        assert!(handle_bridge_command(&mut s, "new 1")
            .unwrap()
            .contains("\"error\":"));
        assert!(handle_bridge_command(&mut s, "new 42 0")
            .unwrap()
            .contains("\"turn\":0"));
        assert!(handle_bridge_command(&mut s, "state")
            .unwrap()
            .contains("\"turn\":0"));
        assert!(handle_bridge_command(&mut s, "play 0")
            .unwrap()
            .contains("\"turn\":1"));
        assert!(handle_bridge_command(&mut s, "cpu 0")
            .unwrap()
            .contains("\"turn\":2"));
        assert!(handle_bridge_command(&mut s, "play")
            .unwrap()
            .contains("\"error\":"));
        assert!(handle_bridge_command(&mut s, "cpu")
            .unwrap()
            .contains("\"error\":"));
        assert!(handle_bridge_command(&mut s, "unknown")
            .unwrap()
            .contains("\"error\":"));
        assert!(handle_bridge_command(&mut s, "quit").is_none());
        let (scores, _, _, moves) = run_selfplay_game(0, [0, 0]);
        assert!(moves > 0);
        assert!(scores[0] >= 0.0 && scores[1] >= 0.0);
    }
}
