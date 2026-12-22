use std::cell::RefCell;
use tg_engine::json::Obj;
use tg_engine::{error_json, Session};

struct Global {
    session: RefCell<Option<Session>>,
    input: RefCell<Vec<u8>>,
    out: RefCell<Vec<u8>>,
}

unsafe impl Sync for Global {}

static G: Global = Global {
    session: RefCell::new(None),
    input: RefCell::new(Vec::new()),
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

fn or_error(result: Result<String, String>) -> String {
    result.unwrap_or_else(|e| error_json(&e))
}

fn player_arg(player: u32) -> Result<u8, String> {
    u8::try_from(player).map_err(|_| "bad_player".into())
}

fn snapshot_json(s: &Session) -> String {
    Obj::new().str("snapshot", &s.export_snapshot()).end()
}

fn import(len: usize) -> Result<Session, String> {
    let input = G.input.borrow();
    let bytes = input.get(..len).ok_or("bad_snapshot")?;
    let text = std::str::from_utf8(bytes).map_err(|_| "bad_snapshot")?;
    Session::import_snapshot(text)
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

#[no_mangle]
pub extern "C" fn tg_state_for(viewer: u32) -> u32 {
    with_session(|s| or_error(player_arg(viewer).and_then(|v| s.state_json_for(v))))
}

#[no_mangle]
pub extern "C" fn tg_play_as(player: u32, expected_turn: u32, id: u32) -> u32 {
    with_session(|s| {
        or_error(player_arg(player).and_then(|p| {
            s.play_as(p, expected_turn, id as usize)?;
            s.state_json_for(p)
        }))
    })
}

#[no_mangle]
pub extern "C" fn tg_export() -> u32 {
    with_session(|s| snapshot_json(s))
}

#[no_mangle]
pub extern "C" fn tg_in_ptr(len: u32) -> *mut u8 {
    let mut input = G.input.borrow_mut();
    *input = vec![0; len as usize];
    input.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn tg_import(len: u32) -> u32 {
    match import(len as usize) {
        Ok(sess) => {
            let json = snapshot_json(&sess);
            *G.session.borrow_mut() = Some(sess);
            emit(json)
        }
        Err(e) => emit(error_json(&e)),
    }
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

        assert!(read_out(tg_state_for(1)).contains("\"viewer\":1"));
        for bad in [2, 256] {
            assert!(read_out(tg_state_for(bad)).contains("\"error\":\"bad_player\""));
            assert!(read_out(tg_play_as(bad, 2, 0)).contains("\"error\":\"bad_player\""));
        }
        assert!(read_out(tg_play_as(1, 2, 0)).contains("\"error\":\"not_your_turn\""));

        let exported = read_out(tg_export());
        let snapshot = exported
            .strip_prefix("{\"snapshot\":\"")
            .and_then(|s| s.strip_suffix("\"}"))
            .unwrap()
            .to_string();
        let played = read_out(tg_play_as(0, 2, 0));
        assert!(played.contains("\"viewer\":0") && played.contains("\"turn\":3"));

        assert_eq!(write_and_import(snapshot.as_bytes()), exported);
        assert!(read_out(tg_state()).contains("\"turn\":2"));
        let bad = "{\"error\":\"bad_snapshot\"}";
        assert_eq!(write_and_import(b"broken"), bad);
        assert_eq!(write_and_import(&[0xff, 0xfe]), bad);
        assert_eq!(read_out(tg_import(1000)), bad);
        assert!(read_out(tg_state()).contains("\"turn\":2"));
    }

    fn write_and_import(bytes: &[u8]) -> String {
        let ptr = tg_in_ptr(bytes.len() as u32);
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len()) };
        read_out(tg_import(bytes.len() as u32))
    }
}
