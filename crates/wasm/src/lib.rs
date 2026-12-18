//! 外部 crate なしの WASM バインディング。
//!
//! wasm-bindgen を使わず、`extern "C"` で数値だけをやり取りする。
//! 各関数は結果の JSON（UTF-8）を内部バッファに書き、そのバイト長を返す。
//! JS 側は `tg_out_ptr()` が返すアドレスから長さ分を読んで TextDecoder で文字列にする。
//!
//! ビルド:
//!   rustup target add wasm32-unknown-unknown
//!   cargo build -p tg-wasm --release --target wasm32-unknown-unknown

use std::cell::RefCell;
use tg_engine::{error_json, Session};

struct Global {
    session: RefCell<Option<Session>>,
    out: RefCell<Vec<u8>>,
}

// wasm32-unknown-unknown はシングルスレッドなので共有しても問題ない
unsafe impl Sync for Global {}

static G: Global = Global { session: RefCell::new(None), out: RefCell::new(Vec::new()) };

fn emit(s: String) -> u32 {
    let mut out = G.out.borrow_mut();
    *out = s.into_bytes();
    out.len() as u32
}

fn with_session(f: impl FnOnce(&mut Session) -> String) -> u32 {
    let mut s = G.session.borrow_mut();
    match s.as_mut() {
        Some(sess) => emit(f(sess)),
        None => emit(error_json("no game; call tg_new first")),
    }
}

/// 直前の呼び出しの出力バッファの先頭アドレス
#[no_mangle]
pub extern "C" fn tg_out_ptr() -> *const u8 {
    G.out.borrow().as_ptr()
}

/// 新しい対局を始める。seed は 64bit を上位・下位の 32bit に分けて渡す
#[no_mangle]
pub extern "C" fn tg_new(seed_lo: u32, seed_hi: u32, first: u32, edges_count: u32) -> u32 {
    let seed = ((seed_hi as u64) << 32) | seed_lo as u64;
    let sess = Session::new(seed, (first & 1) as u8, edges_count != 0);
    let json = sess.state_json();
    *G.session.borrow_mut() = Some(sess);
    emit(json)
}

#[no_mangle]
pub extern "C" fn tg_state() -> u32 {
    with_session(|s| s.state_json())
}

/// state の legal[id] を指す
#[no_mangle]
pub extern "C" fn tg_play(id: u32) -> u32 {
    with_session(|s| s.play_json(id as usize))
}

/// 現在の手番を CPU に指させる（0 = 弱い, 1 = 普通, 2 = 強い）
#[no_mangle]
pub extern "C" fn tg_cpu(level: u32) -> u32 {
    with_session(|s| s.cpu_json(level as u8))
}
