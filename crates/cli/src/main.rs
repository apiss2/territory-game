//! tg: コマンドラインツール
//!
//! 使い方:
//!   tg bridge                         標準入力の1行コマンドに JSON 1行で応答（UI テスト用）
//!       new <seed> <first> <edges>    例: new 42 0 0
//!       state | play <id> | cpu <level>
//!   tg selfplay <games> <levelA> <levelB> [edges]
//!                                     CPU 同士の対戦（先後入れ替え）。level: 0=弱い 1=普通 2=強い

use std::io::{self, BufRead, Write};
use std::time::Instant;

use tg_engine::{error_json, Session};

fn bridge() {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    let mut session: Option<Session> = None;
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let parts: Vec<&str> = line.split_whitespace().collect();
        let num = |k: usize| parts.get(k).and_then(|s| s.parse::<u64>().ok());
        let out = match parts.first().copied() {
            Some("new") => match (num(1), num(2), num(3)) {
                (Some(seed), Some(first), Some(edges)) => {
                    let s = Session::new(seed, first as u8, edges != 0);
                    let j = s.state_json();
                    session = Some(s);
                    j
                }
                _ => error_json("usage: new <seed> <first> <edges>"),
            },
            Some("state") => session.as_ref().map(|s| s.state_json()).unwrap_or_else(|| error_json("no game")),
            Some("play") => match (session.as_mut(), num(1)) {
                (Some(s), Some(id)) => s.play_json(id as usize),
                _ => error_json("usage: play <id>"),
            },
            Some("cpu") => match (session.as_mut(), num(1)) {
                (Some(s), Some(level)) => s.cpu_json(level as u8),
                _ => error_json("usage: cpu <level>"),
            },
            Some("quit") => break,
            _ => error_json("unknown command"),
        };
        let _ = writeln!(stdout, "{out}");
        let _ = stdout.flush();
    }
}

fn selfplay(games: u64, a: u8, b: u8, edges: bool) {
    let mut wins = [0u32; 2];
    let mut draws = 0u32;
    let mut area = [0f64; 2];
    let mut max_ms = 0u128;
    let mut total_ms = 0u128;
    let mut cpu_moves = 0u32;
    for g in 0..games {
        // 偶数局は A が先攻、奇数局は B が先攻
        let first = (g % 2) as u8;
        let mut s = Session::new(1000 + g, first, edges);
        let levels = [a, b];
        while !s.game.is_over() {
            let p = s.game.current() as usize;
            let t = Instant::now();
            s.cpu(levels[p]).expect("cpu move");
            let ms = t.elapsed().as_millis();
            max_ms = max_ms.max(ms);
            total_ms += ms;
            cpu_moves += 1;
        }
        let (s0, s1) = (s.game.score(0).to_f64(), s.game.score(1).to_f64());
        area[0] += s0;
        area[1] += s1;
        if s0 > s1 {
            wins[0] += 1;
        } else if s1 > s0 {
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
            selfplay(n(2, 20), n(3, 1) as u8, n(4, 0) as u8, n(5, 0) != 0);
        }
        _ => eprintln!("usage: tg bridge | tg selfplay <games> <levelA> <levelB> [edges]"),
    }
}
