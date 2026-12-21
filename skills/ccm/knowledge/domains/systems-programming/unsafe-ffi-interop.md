# Unsafe Rust and FFI interop (C, C++, Python, Node)

> Read when: `unsafe` blocks or `unsafe fn`, `extern "C"`, bindgen/cbindgen/cxx, `*-sys` crates, PyO3/maturin, napi-rs, raw pointers, `CString`/`CStr`, `MaybeUninit`, `Box::into_raw`/`from_raw`, callbacks with `void *user_data`, `Pin`, Miri findings, a C/C++ library wrapped in Rust or a Rust library exposed to C. Verified 2026-12-19.

## Pick the bridge
| Direction | Tool | Notes |
|---|---|---|
| Rust calls a C library | `bindgen` into a `foo-sys` crate + a hand-written safe `foo` crate | generate in `build.rs` against the installed headers, or commit generated bindings per target; allowlist the functions you use |
| C (or anything) calls Rust | `#[unsafe(no_mangle)] pub extern "C" fn` + `cbindgen` header | `#[repr(C)]` types only, opaque handles for everything else |
| Rust <-> C++ | `cxx` (`#[cxx::bridge]`) | checked at build time on both sides; `UniquePtr<T>`, `CxxString`, `rust::Box`, `rust::Str`, `Result<T>` maps to exceptions; templates and arbitrary by-value C++ types do not cross |
| Python extension | PyO3 (0.30.1, Rust >= 1.85, CPython >= 3.9) + `maturin` | `Python::attach` to enter the interpreter, `py.detach(...)` around long pure-Rust work so other Python threads run (older code: `with_gil`/`allow_threads`) |
| Node extension | napi-rs | Node-API is ABI-stable across Node majors |
| Browser | `wasm-bindgen` | not a C ABI: separate rules |

## What every `// SAFETY:` comment must prove
1. Validity: the pointer is non-null, aligned for `T`, points to initialised memory that is a valid `T` (valid `bool` 0/1, valid enum discriminant, valid `char`, valid UTF-8 for `str`).
2. Lifetime: the pointee outlives every use, including uses stored by C for later callbacks.
3. Aliasing: while a `&mut T` exists, nothing else reads or writes that memory (C included); while a `&T` exists, nothing writes it (unless inside `UnsafeCell`).
4. Ownership and allocator: who frees it, with which allocator.
5. Threads: why an `unsafe impl Send/Sync` holds (C libraries are often thread-hostile or thread-affine).
6. Panics/unwinding: what state remains if code in the block panics.
A comment that restates the code ("calling C function") proves nothing. Keep blocks small so each comment covers one claim.

## Traps that compile and pass tests
| Code | Why it is wrong | Do instead |
|---|---|---|
| `let p = CString::new(s)?.as_ptr();` | the `CString` temporary dies at the end of the statement: `p` dangles | `let c = CString::new(s)?; f(c.as_ptr());` keep `c` alive for as long as C uses the pointer |
| `CStr::from_ptr(p).to_str().unwrap()` on C data | C may return non-UTF-8, or NULL; lifetime is unbounded | check null, `to_string_lossy()` or handle `Utf8Error`, copy into an owned `String` before the C side frees it |
| C frees a Rust `Box`/`Vec`/`CString` (or Rust frees C memory) | different allocators | export `foo_free(ptr)` that calls `Box::from_raw`/`CString::from_raw`; free C memory with the library's free function |
| `Vec::from_raw_parts(p, len, cap)` with guessed `cap` | capacity must be exactly the original one | carry `cap` with the pointer, or use `Box<[T]>` (`into_raw`/`from_raw`) |
| `mem::uninitialized()` / `mem::zeroed()` for references, `NonNull`, `Box`, enums without a zero variant | instant UB (invalid value) | `MaybeUninit<T>`, write every field, then `assume_init`; arrays `[const { MaybeUninit::uninit() }; N]` |
| C enum received as a Rust `enum` | an out-of-range value from C is UB | receive `c_int`/`u32`, convert with `TryFrom` |
| `&packed.field` | unaligned reference is UB | `&raw const packed.field` and `read_unaligned` |
| `transmute` between structs, or relying on `#[repr(Rust)]` layout | layout unspecified | `#[repr(C)]`, explicit conversions, `bytemuck`/`zerocopy` derives for checked casts |
| `&mut *ptr` while C still holds and writes through `ptr` | aliasing violation | keep raw pointers; create references only for short, exclusive windows |
| `unsafe impl Send for Wrapper {}` around a C handle "to make it compile" | many C libraries are not thread-safe | default `!Send`/`!Sync` (`PhantomData<*mut ()>`); add `Send` only with the library's documented guarantee |
| Rust panic inside a callback C called | unwinding out of `extern "C"` aborts the process (with `panic=unwind`); a C++ exception entering through `extern "C"` is UB | `catch_unwind` at every `extern "C"` entry and return an error code; use `extern "C-unwind"` only when unwinding across is intended on both sides |

## Callbacks and user data
- Shape: `extern "C" fn cb(user: *mut c_void, ...)` with `user` from `Box::into_raw(Box::new(state)) as *mut c_void`. Free it exactly once in the matching unregister/destroy path, after C guarantees no more calls.
- Document which thread C calls back on. If it is a foreign thread, the state must be `Send`, and anything touching the Python interpreter must attach to it first.
- Re-entrancy: a callback that calls back into the same C library may deadlock or corrupt state; check the library's rules.

## Safe wrapper pattern
```rust
pub struct Decoder { raw: NonNull<ffi::decoder>, _not_send: PhantomData<*mut ()> }
impl Decoder {
    pub fn new() -> Result<Self, Error> {
        // SAFETY: decoder_new has no preconditions; NULL means allocation failure.
        let p = unsafe { ffi::decoder_new() };
        NonNull::new(p).map(|raw| Self { raw, _not_send: PhantomData }).ok_or(Error::Alloc)
    }
    pub fn feed(&mut self, data: &[u8]) -> Result<usize, Error> {
        // SAFETY: raw is valid (owned by self, not yet freed); data is valid for len bytes
        // and only read during the call; &mut self gives exclusive access to the decoder.
        let n = unsafe { ffi::decoder_feed(self.raw.as_ptr(), data.as_ptr(), data.len()) };
        if n < 0 { Err(Error::from_code(n)) } else { Ok(n as usize) }
    }
}
impl Drop for Decoder {
    // SAFETY: raw came from decoder_new and is freed exactly once here.
    fn drop(&mut self) { unsafe { ffi::decoder_free(self.raw.as_ptr()) } }
}
```
Borrowed views returned by C (`const char *name(const decoder*)`) get a lifetime tied to `&self`, never `'static`.

## Pin and self-references
- `Pin<&mut T>` promises the value never moves again. Needed for self-referential futures, intrusive lists and C libraries that store a pointer to your struct. Use `std::pin::pin!`/`Box::pin` and `pin-project` for field projection; never `mem::swap`/`replace` a pinned value or move out of it in `Drop`.
- Passing `&mut self` to C that keeps the pointer is a pinning requirement: put the object in `Box::pin` (or a `Box` never moved) and document it.

## Python (PyO3) specifics
- Use the `Bound<'py, T>` API; `Py<T>` for values stored beyond one interpreter attach.
- Detach (`py.detach`) around CPU-heavy or blocking Rust code; never touch Python objects inside the detached closure.
- Free-threaded CPython (3.13t+) removes the GIL: shared Rust state behind `#[pyclass]` needs real synchronisation. Since PyO3 0.28 modules are declared free-thread-safe by default; a module that still relies on the GIL must opt out with `#[pymodule(gil_used = true)]` (https://pyo3.rs/latest/free-threading.html, v0.30.1).
- Build wheels with `maturin build --release`, `abi3` feature for one wheel across Python versions when the API you use allows it; Linux wheels in manylinux containers (glibc floor, see `build-link-abi.md`).

## Testing unsafe and FFI code
- Miri (`cargo +nightly miri test`) finds UB in pure Rust: out-of-bounds, use-after-free, invalid values, uninitialised reads, aliasing violations (Stacked Borrows by default, `MIRIFLAGS=-Zmiri-tree-borrows` for the newer model), data races, leaks. It cannot execute foreign C functions: put the unsafe logic behind a trait and test it with a Rust mock under Miri; test the real FFI path under sanitizers.
- Sanitizers across the boundary: build the C side with `-fsanitize=address`, and the Rust side on nightly with `-Zsanitizer=address` (same sanitizer, same compiler family), then run the integration tests.
- Fuzz the safe wrapper's public API (`cargo fuzz`): it must never trigger UB whatever bytes arrive.
- `cargo geiger` or `rg -n "unsafe"` counts the unsafe surface; review deltas, not totals.
- Clippy: `undocumented_unsafe_blocks`, `multiple_unsafe_ops_per_block`, `missing_safety_doc` as warnings in FFI crates.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Garbage string in C, only in release builds | dangling `CString::as_ptr()` temporary | bind the `CString` to a variable that outlives the call |
| Crash in `free()` | Rust-allocated memory freed by C or the reverse | paired `*_free` functions per allocator |
| Process aborts with "panic in a function that cannot unwind" | panic escaped `extern "C"` | `catch_unwind` at the boundary |
| Python freezes while Rust works | interpreter not released | `py.detach` around the work |
| Works single-threaded, corrupts under threads | false `Send/Sync` on a C handle | remove the impl, add a mutex or one owner thread |
| Miri: "Undefined Behavior: ... retag ..." | reference created over memory C or another pointer mutates | raw pointers, shorter reference lifetimes, `UnsafeCell` |
| Bindings break on another OS/arch | committed bindgen output for one target | generate per target in `build.rs` or commit per target |

## Sources
- RFC 2945 "C-unwind" ABI (panic escaping `extern "C"` aborts; foreign unwinding through `extern "C"` is UB): https://rust-lang.github.io/rfcs/2945-c-unwind-abi.html
- PyO3 crate (0.30.1, minimum Rust/Python): https://docs.rs/crate/pyo3/latest
- PyO3 `Python` token API (`attach`, `detach`): https://docs.rs/pyo3/latest/pyo3/marker/struct.Python.html
- Rust 1.90 rust-lld change (linking context): https://blog.rust-lang.org/2025/09/01/rust-lld-on-1.90.0-stable
