use std::cell::RefCell;
use tg_engine::{error_json, Session};

struct Global {
    session: RefCell<Option<Session>>,
    out: RefCell<Vec<u8>>,
}

unsafe impl Sync for Global {}

static G: Global = Global {
    session: RefCell::new(None),
    out: RefCell::new(Vec::new()),
};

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

#[no_mangle]
pub extern "C" fn tg_out_ptr() -> *const u8 {
    G.out.borrow().as_ptr()
}

#[no_mangle]
pub extern "C" fn tg_new(seed_lo: u32, seed_hi: u32, first: u32) -> u32 {
    let seed = ((seed_hi as u64) << 32) | seed_lo as u64;
    let sess = Session::new(seed, (first & 1) as u8);
    let json = sess.state_json();
    *G.session.borrow_mut() = Some(sess);
    emit(json)
}

#[no_mangle]
pub extern "C" fn tg_state() -> u32 {
    with_session(|s| s.state_json())
}

#[no_mangle]
pub extern "C" fn tg_play(id: u32) -> u32 {
    with_session(|s| s.play_json(id as usize))
}

#[no_mangle]
pub extern "C" fn tg_cpu(level: u32) -> u32 {
    with_session(|s| s.cpu_json(level as u8))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_out(len: u32) -> String {
        let ptr = tg_out_ptr();
        let bytes = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
        std::str::from_utf8(bytes).unwrap().to_string()
    }

    #[test]
    fn wasm_exports_lifecycle() {
        *G.session.borrow_mut() = None;
        let err = read_out(tg_state());
        assert!(err.contains("\"error\":"));
        let s0 = read_out(tg_new(42, 0, 0));
        assert!(s0.contains("\"turn\":0"));
        let s1 = read_out(tg_play(0));
        assert!(s1.contains("\"turn\":1"));
        let s2 = read_out(tg_cpu(0));
        assert!(s2.contains("\"turn\":2"));
    }
}
