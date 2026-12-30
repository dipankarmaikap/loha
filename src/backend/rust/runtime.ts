/**
 * Rust code that is put in front of every program. None of it uses `unsafe`,
 * except the last part, which is only there when the program does.
 */
export interface RuntimeOptions {
    /** Stop when a whole number does not fit, instead of wrapping around. */
    checked: boolean
    /** Problems are caught and reported by the test runner instead of ending the program. */
    test: boolean
    unsafe: boolean
}

export function runtime({ checked, test, unsafe }: RuntimeOptions): string {
    const pick = (whenChecked: string, whenNot: string) => (checked ? whenChecked : whenNot)
    return String.raw`
mod rt {
    use std::any::Any;
    use std::cell::{Cell, RefCell};
    use std::fmt;
    use std::fmt::Write as _;
    use std::hash::{Hash, Hasher};
    use std::io::{BufRead, Read, Write};
    use std::ops::{Deref, DerefMut};
    use std::rc::Rc;
    use std::collections::VecDeque;
    use std::sync::atomic::{AtomicBool, AtomicI64, Ordering::Relaxed};
    use std::sync::{Arc, Condvar, Mutex};

    // Stopping and output

    pub struct Stopped { pub code: &'static str, pub message: String, pub at: String }

    #[cold]
    #[inline(never)]
    pub fn stop(code: &'static str, message: &str, at: &str) -> ! {
        ${test ? "std::panic::panic_any(Stopped { code, message: message.to_string(), at: at.to_string() })" : String.raw`flush();
        eprintln!("error {}: {}\n  {}\n  learn more: loha explain {}", code, message, at, code);
        std::process::exit(1)`}
    }

    #[cold]
    #[inline(never)]
    fn too_big(at: &str) -> ! {
        stop("L0601", "this whole number is too big for its type", at)
    }

    // Output is collected and written in large pieces, unless a person is watching.
    struct Output { waiting: Vec<u8>, live: bool }
    thread_local! {
        static OUTPUT: RefCell<Output> = RefCell::new(Output {
            waiting: Vec::with_capacity(1 << 13),
            // Nobody writes what is left at the end of a thread that C started.
            live: lowest() == 0 || std::io::IsTerminal::is_terminal(&std::io::stdout()),
        });
    }

    impl Output {
        fn send(&mut self) {
            let mut out = std::io::stdout().lock();
            // The reader may have gone away, as in "program | head". That is not an error.
            if out.write_all(&self.waiting).and_then(|_| out.flush()).is_err() { std::process::exit(0) }
            self.waiting.clear();
        }
    }

    pub fn flush() {
        let _ = OUTPUT.try_with(|o| if let Ok(mut o) = o.try_borrow_mut() { o.send() });
    }

    pub fn print(text: fmt::Arguments) { put(text, true) }
    pub fn write(text: &Str) { put(format_args!("{}", text), false) }

    fn put(text: fmt::Arguments, line: bool) {
        OUTPUT.with(|o| {
            let mut o = o.borrow_mut();
            let _ = o.waiting.write_fmt(text);
            if line { o.waiting.push(b'\n') }
            if o.live || o.waiting.len() >= 1 << 13 { o.send() }
        })
    }

    pub fn printError(text: &Str) { flush(); eprintln!("{}", text) }
    pub fn exit(code: i64, at: &str) -> ! {
        ${test ? 'stop("L0612", &format!("this test ended the program with \`exit({})\`", code), at)' : "flush(); std::process::exit(code as i32)"}
    }

    /// Runs the program with plenty of room for functions that call themselves.
    pub fn start(main: fn()) {
        // Rust makes slower code when it merges the program with the start of the thread.
        let main = std::hint::black_box(main);
        let program = std::thread::Builder::new().stack_size(256 << 20).spawn(move || {
            let here = 0u8;
            set_lowest((&here as *const u8 as usize).saturating_sub(254 << 20));
            main();
            flush()
        });
        if program.expect("the program could not start").join().is_err() { std::process::exit(1) }
    }

    /// How far down the memory for calls may be used.
${unsafe ? `    // C can call from threads of its own, which are not checked.
    thread_local! { static LOWEST: Cell<usize> = const { Cell::new(0) }; }
    #[inline(always)] fn lowest() -> usize { LOWEST.with(|l| l.get()) }
    fn set_lowest(at: usize) { LOWEST.with(|l| l.set(at)) }` : `    static LOWEST: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    #[inline(always)] fn lowest() -> usize { LOWEST.load(Relaxed) }
    fn set_lowest(at: usize) { LOWEST.store(at, Relaxed) }`}

    /// Stops the program with a clear message before its calls run out of room.
    #[inline(always)]
    pub fn room(at: &'static str) {
        let here = 0u8;
        if (&here as *const u8 as usize) < lowest() { no_room(at) }
    }
    #[cold]
    #[inline(never)]
    fn no_room(at: &str) -> ! { stop("L0610", "too many calls inside each other", at) }

    // Whole numbers

    pub trait Int: Copy + PartialEq {
        const ZERO: Self;
        fn add(self, b: Self, at: &'static str) -> Self;
        fn sub(self, b: Self, at: &'static str) -> Self;
        fn mul(self, b: Self, at: &'static str) -> Self;
        fn div(self, b: Self, at: &'static str) -> Self;
        fn rem(self, b: Self, at: &'static str) -> Self;
        fn neg(self, at: &'static str) -> Self;
        fn shl(self, b: Self, at: &'static str) -> Self;
        fn shr(self, b: Self, at: &'static str) -> Self;
        fn wide(self) -> i128;
        fn narrow(value: i128, at: &'static str) -> Self;
        fn from_float(value: f64, at: &'static str) -> Self;
    }

    macro_rules! int {
        ($($t:ident)*) => { $(
            impl Int for $t {
                const ZERO: Self = 0;
                #[inline(always)]
                fn add(self, b: Self, at: &'static str) -> Self {
                    ${pick("match self.checked_add(b) { Some(v) => v, None => too_big(at) }", "self.wrapping_add(b)")}
                }
                #[inline(always)]
                fn sub(self, b: Self, at: &'static str) -> Self {
                    ${pick("match self.checked_sub(b) { Some(v) => v, None => too_big(at) }", "self.wrapping_sub(b)")}
                }
                #[inline(always)]
                fn mul(self, b: Self, at: &'static str) -> Self {
                    ${pick("match self.checked_mul(b) { Some(v) => v, None => too_big(at) }", "self.wrapping_mul(b)")}
                }
                #[inline(always)]
                fn div(self, b: Self, at: &'static str) -> Self {
                    if b == 0 { stop("L0602", "a whole number was divided by zero", at) }
                    ${pick("match self.checked_div(b) { Some(v) => v, None => too_big(at) }", "self.wrapping_div(b)")}
                }
                #[inline(always)]
                fn rem(self, b: Self, at: &'static str) -> Self {
                    if b == 0 { stop("L0602", "a whole number was divided by zero", at) }
                    self.wrapping_rem(b)
                }
                #[inline(always)]
                fn neg(self, at: &'static str) -> Self {
                    ${pick("match self.checked_neg() { Some(v) => v, None => too_big(at) }", "self.wrapping_neg()")}
                }
                #[inline(always)]
                fn shl(self, b: Self, at: &'static str) -> Self {
                    ${pick("shift_fits(b as i128, <$t>::BITS, at);", "")}
                    self.wrapping_shl(b as u32)
                }
                #[inline(always)]
                fn shr(self, b: Self, at: &'static str) -> Self {
                    ${pick("shift_fits(b as i128, <$t>::BITS, at);", "")}
                    self.wrapping_shr(b as u32)
                }
                #[inline(always)]
                fn wide(self) -> i128 { self as i128 }
                #[inline(always)]
                fn narrow(value: i128, at: &'static str) -> Self {
                    ${pick("match <$t>::try_from(value) { Ok(v) => v, Err(_) => does_not_fit(at) }", "value as $t")}
                }
                #[inline(always)]
                fn from_float(value: f64, at: &'static str) -> Self {
                    ${pick("if value.is_nan() { does_not_fit(at) } Self::narrow(value as i128, at)", "value as $t")}
                }
            }
        )* };
    }
    int!(i8 i16 i32 i64 u8 u16 u32 u64);

    #[inline(always)]
    fn shift_fits(by: i128, bits: u32, at: &str) {
        if by < 0 || by >= bits as i128 { stop("L0603", "this shift is too far for its type", at) }
    }

    #[cold]
    #[inline(never)]
    fn does_not_fit(at: &str) -> ! {
        stop("L0604", "this number does not fit in the new type", at)
    }

    pub fn math_abs_int<T: Int + PartialOrd>(a: T, at: &'static str) -> T { if a < T::ZERO { a.neg(at) } else { a } }
    pub fn math_min_int<T: Ord>(a: T, b: T) -> T { a.min(b) }
    pub fn math_max_int<T: Ord>(a: T, b: T) -> T { a.max(b) }

    pub trait Decimal: Copy + PartialOrd { fn absolute(self) -> Self; fn is_number(self) -> bool; }
    impl Decimal for f32 { fn absolute(self) -> f32 { self.abs() } fn is_number(self) -> bool { !self.is_nan() } }
    impl Decimal for f64 { fn absolute(self) -> f64 { self.abs() } fn is_number(self) -> bool { !self.is_nan() } }
    pub fn math_abs_float<T: Decimal>(a: T) -> T { a.absolute() }
    pub fn math_min_float<T: Decimal>(a: T, b: T) -> T { if !a.is_number() || a < b { a } else { b } }
    pub fn math_max_float<T: Decimal>(a: T, b: T) -> T { if !a.is_number() || a > b { a } else { b } }
    macro_rules! math { ($($name:ident $method:ident)*) => { $(#[inline(always)] pub fn $name(a: f64) -> f64 { a.$method() })* } }
    math!(math_sqrt sqrt math_sin sin math_cos cos math_tan tan math_asin asin math_acos acos math_atan atan math_exp exp
        math_log ln math_log2 log2 math_log10 log10 math_floor floor math_ceil ceil math_trunc trunc);
    pub fn math_round(a: f64) -> f64 { let down = a.floor(); if a - down >= 0.5 { down + 1.0 } else { down } }
    pub fn math_atan2(a: f64, b: f64) -> f64 { a.atan2(b) }
    pub fn math_pow(a: f64, b: f64) -> f64 { a.powf(b) }

    pub struct Random(pub u64);
    impl Random {
        pub fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
            z ^ (z >> 31)
        }
        pub fn below(&mut self, limit: u64) -> u64 { if limit == 0 { 0 } else { self.next() % limit } }
    }
    thread_local! {
        static RANDOM: RefCell<Random> = RefCell::new(Random(
            std::hash::BuildHasher::hash_one(&std::collections::hash_map::RandomState::new(), 1u8)));
    }
    pub fn math_random() -> f64 { RANDOM.with(|r| (r.borrow_mut().next() >> 11) as f64 / (1u64 << 53) as f64) }

    // Text

    /// Text. Copying one is cheap: a literal is a pointer, short text is kept in place, and the rest is shared.
    #[derive(Clone)]
    pub enum Str {
        Literal(&'static str),
        Small(u8, [u8; SMALL]),
        Shared(Rc<String>),
    }
    /// The most that fits without making a Str larger.
    const SMALL: usize = 22;

    impl Str {
        #[inline]
        pub fn new(text: String) -> Str { if text.len() <= SMALL { Str::small(text.as_bytes()) } else { Str::Shared(Rc::new(text)) } }

        #[inline]
        fn small(bytes: &[u8]) -> Str {
            let mut place = [0; SMALL];
            place[..bytes.len()].copy_from_slice(bytes);
            Str::Small(bytes.len() as u8, place)
        }

        #[inline]
        pub fn as_bytes(&self) -> &[u8] {
            match self {
                Str::Literal(s) => s.as_bytes(),
                Str::Small(n, place) => &place[..(*n as usize).min(SMALL)],
                Str::Shared(s) => s.as_bytes(),
            }
        }

        #[inline]
        pub fn as_str(&self) -> &str {
            match self {
                Str::Literal(s) => s,
                Str::Shared(s) => s.as_str(),
                Str::Small(..) => match std::str::from_utf8(self.as_bytes()) { Ok(s) => s, Err(_) => unreachable!() },
            }
        }

        /// Text made from a pattern with values in it.
        pub fn made(text: fmt::Arguments) -> Str {
            let mut out = Str::Small(0, [0; SMALL]);
            let _ = out.write_fmt(text);
            out
        }

        pub fn join(parts: &[&str]) -> Str {
            let length = parts.iter().map(|p| p.len()).sum::<usize>();
            if length <= SMALL {
                let mut out = Str::Small(0, [0; SMALL]);
                for p in parts { out.append(p) }
                return out;
            }
            let mut text = String::with_capacity(length);
            for p in parts { text.push_str(p) }
            Str::Shared(Rc::new(text))
        }

        /// Adds to the end in place when nothing else uses this text.
        #[inline]
        pub fn append(&mut self, more: &str) {
            match self {
                Str::Shared(s) => if let Some(text) = Rc::get_mut(s) { text.push_str(more); return },
                Str::Small(n, place) => {
                    let (from, to) = (*n as usize, *n as usize + more.len());
                    if to <= SMALL {
                        place[from..to].copy_from_slice(more.as_bytes());
                        *n = to as u8;
                        return;
                    }
                }
                _ => {}
            }
            self.grow(more)
        }

        #[inline(never)]
        fn grow(&mut self, more: &str) {
            let length = self.as_bytes().len() + more.len();
            if length <= SMALL { *self = Str::join(&[self.as_str(), more]); return }
            // Text that is added to once is often added to again.
            let mut text = String::with_capacity(length * 2);
            text.push_str(self.as_str());
            text.push_str(more);
            *self = Str::Shared(Rc::new(text));
        }

        pub fn append_all(&mut self, parts: &[&str]) { for p in parts { self.append(p) } }
        pub fn append_made(&mut self, text: fmt::Arguments) { let _ = self.write_fmt(text); }
    }

    impl fmt::Write for Str { #[inline] fn write_str(&mut self, text: &str) -> fmt::Result { self.append(text); Ok(()) } }
    impl From<&str> for Str {
        #[inline]
        fn from(text: &str) -> Str { if text.len() <= SMALL { Str::small(text.as_bytes()) } else { Str::Shared(Rc::new(text.to_string())) } }
    }
    impl PartialEq for Str { #[inline] fn eq(&self, other: &Str) -> bool { self.as_bytes() == other.as_bytes() } }
    impl Eq for Str {}
    impl PartialOrd for Str { fn partial_cmp(&self, other: &Str) -> Option<std::cmp::Ordering> { Some(self.cmp(other)) } }
    impl Ord for Str { fn cmp(&self, other: &Str) -> std::cmp::Ordering { self.as_bytes().cmp(other.as_bytes()) } }
    impl Hash for Str { fn hash<H: Hasher>(&self, state: &mut H) { state.write(self.as_bytes()) } }
    impl fmt::Display for Str {
        fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { f.write_str(self.as_str()) }
    }

    /// Shows decimals the way TypeScript names the special ones.
    pub struct Float<T>(pub T);

    /// Rust and TypeScript both show the fewest digits that give the same number back. When it is
    /// exactly between two of those, Rust takes the upper one and TypeScript the even one.
    fn to_even<T: Copy + Into<f64> + fmt::LowerExp + std::str::FromStr>(value: T, text: String) -> String {
        let wide: f64 = value.into();
        // Only a long number with few bits after the point can be exactly between two short ones.
        if text.len() < 7 || wide.abs() >= 1e40 || (wide * (1u64 << 40) as f64).fract() != 0.0 { return text }
        let exact = format!("{:.60e}", value);
        let digits = |t: &str| t.split('e').next().unwrap_or("").bytes().filter(|b| b.is_ascii_digit()).map(|b| b as char).collect::<String>();
        let (exact, mut short) = (digits(&exact).trim_end_matches('0').to_string(), digits(&format!("{:e}", value)).into_bytes());
        let last = short.len() - 1;
        if exact.len() != short.len() + 1 || !exact.ends_with('5') || short[last] % 2 == 0 || exact.as_bytes()[..=last] == short[..] { return text }
        short[last] -= 1;
        // The last digit that is not zero, in front of the exponent.
        let end = text.find('e').unwrap_or(text.len());
        let Some(place) = text[..end].rfind(|c: char| matches!(c, '1'..='9')) else { return text };
        let even = format!("{}{}{}", &text[..place], short[last] as char, &text[place + 1..]);
        // Next to a power of two, the lower one can already belong to another number.
        if even.parse::<T>().is_ok_and(|v| v.into() == wide) { even } else { text }
    }

    impl<T: Copy + Into<f64> + fmt::Display + fmt::LowerExp + std::str::FromStr> fmt::Display for Float<T> {
        fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
            let wide: f64 = self.0.into();
            if wide.is_infinite() {
                f.write_str(if wide > 0.0 { "Infinity" } else { "-Infinity" })
            } else if wide == 0.0 {
                f.write_str("0")
            } else if wide.abs() >= 1e21 || wide.abs() < 1e-6 {
                // The same borders as in TypeScript, which also writes the sign: 1e+21.
                let text = to_even(self.0, format!("{:e}", self.0));
                f.write_str(&if text.contains("e-") { text } else { text.replace('e', "e+") })
            } else {
                f.write_str(&to_even(self.0, self.0.to_string()))
            }
        }
    }

    #[cold]
    #[inline(never)]
    fn outside(index: i64, length: usize, at: &str) -> ! {
        stop("L0605", &format!("position {} is outside the list, which has {} items", index, length), at)
    }

    #[inline]
    pub fn string_length(text: &Str) -> i64 { text.as_bytes().len() as i64 }
    #[inline(always)]
    pub fn string_at<I: Int>(text: &Str, index: I, at: &'static str) -> u8 {
        let bytes = text.as_bytes();
        let i = index.wide() as i64;
        match bytes.get(i as usize) { Some(b) => *b, None => outside(i, bytes.len(), at) }
    }
    fn cut(text: &str, position: i64, at: &str) -> usize {
        if position < 0 || position as usize > text.len() { outside(position, text.len(), at) }
        if !text.is_char_boundary(position as usize) { stop("L0606", &format!("position {} is inside a character", position), at) }
        position as usize
    }
    pub fn string_slice(text: &Str, from: i64, to: Option<i64>, at: &'static str) -> Str {
        let t = text.as_str();
        let (from, to) = (cut(t, from, at), cut(t, to.unwrap_or(t.len() as i64), at));
        if to <= from { Str::Literal("") } else { Str::from(&t[from..to]) }
    }
    pub fn string_indexOf(text: &Str, part: &Str, from: Option<i64>) -> Option<i64> {
        let from = from.unwrap_or(0).max(0) as usize;
        let (t, p) = (text.as_str(), part.as_str());
        if from > t.len() { return None }
        // Searching from inside a character starts at the next one.
        let start = (from..=t.len()).find(|i| t.is_char_boundary(*i))?;
        t[start..].find(p).map(|i| (i + start) as i64)
    }
    pub fn string_includes(text: &Str, part: &Str) -> bool { text.as_str().contains(part.as_str()) }
    pub fn string_startsWith(text: &Str, part: &Str) -> bool { text.as_str().starts_with(part.as_str()) }
    pub fn string_endsWith(text: &Str, part: &Str) -> bool { text.as_str().ends_with(part.as_str()) }
    pub fn string_split(text: &Str, by: &Str) -> Vec<Str> {
        if by.as_str().is_empty() { return string_characters(text) }
        text.as_str().split(by.as_str()).map(Str::from).collect()
    }
    pub fn string_trim(text: &Str) -> Str { Str::from(text.as_str().trim()) }
    pub fn string_toUpperCase(text: &Str) -> Str { Str::new(text.as_str().to_uppercase()) }
    pub fn string_toLowerCase(text: &Str) -> Str { Str::new(text.as_str().to_lowercase()) }
    pub fn string_replaceAll(text: &Str, old: &Str, new: &Str) -> Str { Str::new(text.as_str().replace(old.as_str(), new.as_str())) }
    pub fn string_repeat(text: &Str, times: i64, at: &'static str) -> Str {
        if times < 0 { stop("L0604", "text cannot be repeated a negative number of times", at) }
        has_room::<u8>(times as usize, text.as_bytes().len(), at);
        Str::new(text.as_str().repeat(times as usize))
    }
    fn padding(text: &Str, length: i64, with: Option<&Str>, at: &str) -> String {
        let missing = length.saturating_sub(text.as_str().chars().count() as i64).max(0) as usize;
        has_room::<u8>(missing, 1, at);
        with.map_or(" ", |w| w.as_str()).chars().cycle().take(missing).collect()
    }
    pub fn string_padStart(text: &Str, length: i64, with: Option<&Str>, at: &'static str) -> Str { Str::join(&[&padding(text, length, with, at), text.as_str()]) }
    pub fn string_padEnd(text: &Str, length: i64, with: Option<&Str>, at: &'static str) -> Str { Str::join(&[text.as_str(), &padding(text, length, with, at)]) }
    pub fn string_characters(text: &Str) -> Vec<Str> {
        let mut buffer = [0u8; 4];
        text.as_str().chars().map(|c| Str::from(&*c.encode_utf8(&mut buffer))).collect()
    }
    pub fn string_bytes(text: &Str) -> Vec<u8> { text.as_bytes().to_vec() }
    pub fn textFromBytes(bytes: &Vec<u8>) -> Option<Str> { std::str::from_utf8(bytes).ok().map(Str::from) }
    pub fn parseInt(text: &Str) -> Result<i64, [Str; 1]> {
        let t = text.as_str().trim();
        t.parse::<i64>().map_err(|_| [text.clone()])
    }
    pub fn parseFloat(text: &Str) -> Result<f64, [Str; 1]> {
        let t = text.as_str().trim();
        // Rust also reads words such as "inf" and "nan". Those are not numbers a person wrote.
        if t.bytes().any(|b| !matches!(b, b'0'..=b'9' | b'.' | b'-' | b'+' | b'e' | b'E')) { return Err([text.clone()]) }
        t.parse::<f64>().map_err(|_| [text.clone()])
    }

    // Values that can be null

    pub trait Nullable: Sized {
        type Item;
        fn some(value: Self::Item) -> Self;
        fn none() -> Self;
        fn view(&self) -> Option<&Self::Item>;
        fn get_mut(&mut self) -> &mut Self::Item;
        fn open(self) -> Self::Item;
        #[inline(always)]
        fn get(&self) -> &Self::Item { some(self.view()) }
    }

    #[cold]
    #[inline(never)]
    fn was_null() -> ! { unreachable!("a value that was checked is null") }

    #[inline(always)]
    pub fn some<T>(value: Option<T>) -> T { match value { Some(v) => v, None => was_null() } }

    impl<T> Nullable for Option<T> {
        type Item = T;
        #[inline(always)] fn some(value: T) -> Self { Some(value) }
        #[inline(always)] fn none() -> Self { None }
        #[inline(always)] fn view(&self) -> Option<&T> { self.as_ref() }
        #[inline(always)] fn get_mut(&mut self) -> &mut T { some(self.as_mut()) }
        #[inline(always)] fn open(self) -> T { some(self) }
    }

    impl<T: 'static> Nullable for Deep<Option<Box<T>>> {
        type Item = T;
        #[inline(always)] fn some(value: T) -> Self { Deep(Some(Box::new(value))) }
        #[inline(always)] fn none() -> Self { Deep(None) }
        #[inline(always)] fn view(&self) -> Option<&T> { self.0.as_deref() }
        #[inline(always)] fn get_mut(&mut self) -> &mut T { some(self.0.as_deref_mut()) }
        #[inline(always)] fn open(mut self) -> T { *some(self.0.take()) }
    }

    pub fn take<T: Nullable>(place: &mut T) -> T { std::mem::replace(place, T::none()) }
    pub fn opened<T: Nullable>(value: T) -> T::Item { value.open() }
    pub fn deep<T: 'static>(value: Option<T>) -> Deep<Option<Box<T>>> { Deep(value.map(Box::new)) }

    // Objects that can contain more of themselves

    /// Rust frees nested objects by calling itself, which fails for long chains.
    /// This frees the first levels that way and puts the rest in a queue.
    pub struct Deep<C: Contents>(C);
    impl<C: Contents + Clone> Clone for Deep<C> {
        #[inline]
        fn clone(&self) -> Self { room("while copying an object with too many levels"); Deep(self.0.clone()) }
    }

    pub trait Contents: Default + 'static { fn is_nothing(&self) -> bool; }
    impl<T: 'static> Contents for Option<Box<T>> { #[inline(always)] fn is_nothing(&self) -> bool { self.is_none() } }
    impl<T: 'static> Contents for Vec<T> { #[inline(always)] fn is_nothing(&self) -> bool { self.is_empty() } }
    impl<K: Key, V: 'static> Contents for Map<K, V> { #[inline(always)] fn is_nothing(&self) -> bool { self.slots.is_empty() } }

    const LEVELS: u32 = 200;
    thread_local! {
        static LEVEL: Cell<u32> = const { Cell::new(0) };
        static QUEUE: RefCell<Vec<Box<dyn Any>>> = const { RefCell::new(Vec::new()) };
    }

    impl<C: Contents> Deep<C> {
        #[inline(always)] pub fn new(contents: C) -> Self { Deep(contents) }
    }
    impl<C: Contents> Default for Deep<C> { fn default() -> Self { Deep(C::default()) } }
    impl<C: Contents> Deref for Deep<C> { type Target = C; #[inline(always)] fn deref(&self) -> &C { &self.0 } }
    impl<C: Contents> DerefMut for Deep<C> { #[inline(always)] fn deref_mut(&mut self) -> &mut C { &mut self.0 } }
    impl<C: Contents> Drop for Deep<C> {
        #[inline]
        fn drop(&mut self) {
            if !self.0.is_nothing() { free(std::mem::take(&mut self.0)) }
        }
    }

    fn free<C: 'static>(contents: C) {
        let level = LEVEL.with(|l| l.get());
        if level >= LEVELS {
            QUEUE.with(|q| q.borrow_mut().push(Box::new(contents)));
            return;
        }
        LEVEL.with(|l| l.set(level + 1));
        drop(contents);
        if level == 0 {
            while let Some(next) = QUEUE.with(|q| q.borrow_mut().pop()) { drop(next) }
        }
        LEVEL.with(|l| l.set(level));
    }

    // Arrays

    /// Stops with a clear message when something very large does not fit in memory.
    fn has_room<T>(length: usize, each: usize, at: &str) {
        let size = length.saturating_mul(each).saturating_mul(std::mem::size_of::<T>());
        if size > 1 << 28 && Vec::<u8>::new().try_reserve_exact(size).is_err() {
            stop("L0611", "there is not enough memory for something this large", at)
        }
    }

    #[inline(always)]
    pub fn at<'a, T, I: Int>(list: &'a [T], index: I, place: &'static str) -> &'a T {
        let i = index.wide() as i64;
        match list.get(i as usize) { Some(v) => v, None => outside(i, list.len(), place) }
    }
    #[inline(always)]
    pub fn at_mut<'a, T, I: Int>(index: I, list: &'a mut [T], place: &'static str) -> &'a mut T {
        let i = index.wide() as i64;
        let length = list.len();
        match list.get_mut(i as usize) { Some(v) => v, None => outside(i, length, place) }
    }
    #[inline(always)] pub fn array_length<T>(list: &Vec<T>) -> i64 { list.len() as i64 }
    #[inline(always)] pub fn array_push<T>(list: &mut Vec<T>, item: T) { list.push(item) }
    #[inline(always)] pub fn array_pop<T>(list: &mut Vec<T>) -> Option<T> { list.pop() }
    pub fn array_insert<T>(list: &mut Vec<T>, index: i64, item: T, at: &'static str) {
        if index < 0 || index as usize > list.len() { outside(index, list.len(), at) }
        list.insert(index as usize, item)
    }
    pub fn array_remove<T>(list: &mut Vec<T>, index: i64, at: &'static str) -> T {
        if index < 0 || index as usize >= list.len() { outside(index, list.len(), at) }
        list.remove(index as usize)
    }
    pub trait IntoItems<T> { fn items(self) -> Vec<T>; }
    impl<T> IntoItems<T> for Vec<T> { fn items(self) -> Vec<T> { self } }
    impl<T: 'static> IntoItems<T> for Deep<Vec<T>> { fn items(mut self) -> Vec<T> { std::mem::take(&mut self.0) } }
    pub fn array_append<T>(list: &mut Vec<T>, more: impl IntoItems<T>) { list.append(&mut more.items()) }
    pub fn array_clear<T>(list: &mut Vec<T>) { list.clear() }
    pub fn array_reverse<T>(list: &mut Vec<T>) { list.reverse() }
    pub fn array_slice<T: Clone>(list: &Vec<T>, from: i64, to: Option<i64>, at: &'static str) -> Vec<T> {
        let to = to.unwrap_or(list.len() as i64);
        for i in [from, to] { if i < 0 || i as usize > list.len() { outside(i, list.len(), at) } }
        if to <= from { Vec::new() } else { list[from as usize..to as usize].to_vec() }
    }
    pub trait Same<T: ?Sized> { fn same(&self, other: &T) -> bool; }
    impl<T: PartialEq> Same<T> for T { fn same(&self, other: &T) -> bool { self == other } }
    pub fn array_includes<T: PartialEq>(list: &Vec<T>, item: impl std::borrow::Borrow<T>) -> bool { list.contains(item.borrow()) }
    pub fn array_indexOf<T: PartialEq>(list: &Vec<T>, item: impl std::borrow::Borrow<T>) -> Option<i64> {
        list.iter().position(|x| x == item.borrow()).map(|i| i as i64)
    }
    pub fn array_join(list: &Vec<Str>, by: &Str) -> Str {
        let mut text = String::new();
        for (i, item) in list.iter().enumerate() {
            if i > 0 { text.push_str(by.as_str()) }
            text.push_str(item.as_str());
        }
        Str::new(text)
    }
    pub fn filled<T: Clone>(length: i64, item: T, at: &'static str) -> Vec<T> {
        if length < 0 { stop("L0604", "an array cannot have a negative length", at) }
        has_room::<T>(length as usize, 1, at);
        vec![item; length as usize]
    }
    pub fn swap<T>(list: &mut Vec<T>, i: i64, j: i64, at: &'static str) {
        for k in [i, j] { if k < 0 || k as usize >= list.len() { outside(k, list.len(), at) } }
        list.swap(i as usize, j as usize)
    }
    pub trait Order { fn order(&self, other: &Self) -> std::cmp::Ordering; }
    macro_rules! order { ($($t:ty)*) => { $(impl Order for $t { #[inline] fn order(&self, other: &Self) -> std::cmp::Ordering { self.cmp(other) } })* } }
    order!(i8 i16 i32 i64 u8 u16 u32 u64 Str);
    impl Order for f32 { #[inline] fn order(&self, other: &Self) -> std::cmp::Ordering { self.total_cmp(other) } }
    impl Order for f64 { #[inline] fn order(&self, other: &Self) -> std::cmp::Ordering { self.total_cmp(other) } }
    pub fn sort<T: Order>(list: &mut Vec<T>) { list.sort_by(|a, b| a.order(b)) }
    pub fn sort_by<T>(list: &mut Vec<T>, mut order: impl FnMut(&T, &T) -> i64) {
        // An order that contradicts itself must not end the program, so this uses its own merge sort.
        let n = list.len();
        if n < 2 { return }
        let mut from: Vec<usize> = (0..n).collect();
        let mut to = from.clone();
        let mut width = 1;
        while width < n {
            for start in (0..n).step_by(2 * width) {
                let (middle, end) = ((start + width).min(n), (start + 2 * width).min(n));
                let (mut a, mut b) = (start, middle);
                for slot in &mut to[start..end] {
                    if a < middle && (b >= end || order(&list[from[a]], &list[from[b]]) <= 0) { *slot = from[a]; a += 1 }
                    else { *slot = from[b]; b += 1 }
                }
            }
            std::mem::swap(&mut from, &mut to);
            width *= 2;
        }
        let mut items: Vec<Option<T>> = std::mem::take(list).into_iter().map(Some).collect();
        list.extend(from.into_iter().map(|i| some(items[i].take())));
    }

    // Maps. Keys stay in the order they were added, as in TypeScript.

    pub trait Key: Clone + Eq + Hash + 'static {}
    impl<T: Clone + Eq + Hash + 'static> Key for T {}

    /// Items in the order they were added, and a table that finds them.
    /// Each place in the table is 0, or half a hash and the position of an item plus one.
    #[derive(Clone)]
    pub struct Map<K: Key, V> { table: Vec<u64>, slots: Vec<Option<(K, V)>>, used: usize, careful: bool }

    /// A quick hash with a random start.
    struct Quick(u64);
    impl Quick {
        #[inline(always)]
        fn mix(&mut self, v: u64) {
            let wide = ((self.0 ^ v) as u128).wrapping_mul(0x9e37_79b9_7f4a_7c15);
            self.0 = (wide as u64) ^ ((wide >> 64) as u64);
        }
    }
    impl Hasher for Quick {
        #[inline]
        fn write(&mut self, bytes: &[u8]) {
            self.mix(bytes.len() as u64);
            let mut parts = bytes.chunks_exact(8);
            for p in &mut parts { self.mix(p.iter().rev().fold(0, |n, b| n << 8 | *b as u64)) }
            let rest = parts.remainder();
            if !rest.is_empty() { self.mix(rest.iter().rev().fold(0, |n, b| n << 8 | *b as u64)) }
        }
        #[inline(always)] fn write_u8(&mut self, v: u8) { self.mix(v as u64) }
        #[inline(always)] fn write_u16(&mut self, v: u16) { self.mix(v as u64) }
        #[inline(always)] fn write_u32(&mut self, v: u32) { self.mix(v as u64) }
        #[inline(always)] fn write_u64(&mut self, v: u64) { self.mix(v) }
        #[inline(always)] fn write_usize(&mut self, v: usize) { self.mix(v as u64) }
        #[inline(always)] fn finish(&self) -> u64 { self.0 }
    }
    static START: std::sync::OnceLock<(u64, std::collections::hash_map::RandomState)> = std::sync::OnceLock::new();
    fn begin() -> (u64, std::collections::hash_map::RandomState) {
        let safe = std::collections::hash_map::RandomState::new();
        (std::hash::BuildHasher::hash_one(&safe, 1u8), safe)
    }
    /// Far more steps than chance explains. Someone may be choosing keys that end up in the same place.
    const SUSPICIOUS: usize = 2000;

    impl<K: Key, V> Default for Map<K, V> { fn default() -> Self { Map { table: Vec::new(), slots: Vec::new(), used: 0, careful: false } } }
    impl<K: Key, V> Map<K, V> {
        #[inline]
        fn hash(&self, key: &K) -> u32 {
            let (start, safe) = START.get_or_init(begin);
            let h = if self.careful { std::hash::BuildHasher::hash_one(safe, key) } else { let mut q = Quick(*start); key.hash(&mut q); q.finish() };
            (h ^ (h >> 32)) as u32
        }
        /// The place in the table and the position of an item.
        #[inline]
        fn find(&self, key: &K, hash: u32) -> Option<(usize, usize)> {
            if self.table.is_empty() { return None }
            let mask = self.table.len() - 1;
            let mut at = hash as usize & mask;
            loop {
                let entry = self.table[at & mask];
                if entry == 0 { return None }
                if (entry >> 32) as u32 == hash {
                    let i = (entry as u32 - 1) as usize;
                    if let Some(Some((k, _))) = self.slots.get(i) { if k == key { return Some((at, i)) } }
                }
                at = (at + 1) & mask;
            }
        }
        /// Puts an entry in the first free place. Returns how many steps that took.
        #[inline]
        fn put(table: &mut [u64], entry: u64) -> usize {
            let mask = table.len() - 1;
            let mut at = (entry >> 32) as usize & mask;
            let mut steps = 0;
            while table[at] != 0 { at = (at + 1) & mask; steps += 1 }
            table[at] = entry;
            steps
        }
        fn grow(&mut self) {
            let mut table = vec![0; (self.table.len() * 2).max(8)];
            for e in &self.table { if *e != 0 { Self::put(&mut table, *e); } }
            self.table = table;
        }
        fn insert(&mut self, key: K, hash: u32, value: V) {
            if (self.used + 1) * 5 > self.table.len() * 4 { self.grow() }
            if self.slots.len() >= u32::MAX as usize - 1 { stop("L0604", "a Map cannot hold this many items", "") }
            let steps = Self::put(&mut self.table, (hash as u64) << 32 | (self.slots.len() as u64 + 1));
            self.slots.push(Some((key, value)));
            self.used += 1;
            if steps > SUSPICIOUS && !self.careful { self.be_careful() }
        }
        /// Starts again with the hash that nobody can predict.
        #[cold]
        #[inline(never)]
        fn be_careful(&mut self) {
            self.careful = true;
            let mut table = vec![0; self.table.len()];
            for (i, slot) in self.slots.iter().enumerate() {
                if let Some((k, _)) = slot { Self::put(&mut table, (self.hash(k) as u64) << 32 | (i as u64 + 1)); }
            }
            self.table = table;
        }
        fn remove(&mut self, key: &K) -> Option<V> {
            let (mut hole, i) = self.find(key, self.hash(key))?;
            // Move later entries back, so that every search still ends at a free place.
            let mask = self.table.len() - 1;
            let mut at = hole;
            loop {
                at = (at + 1) & mask;
                let entry = self.table[at];
                if entry == 0 { break }
                let home = (entry >> 32) as usize & mask;
                if at.wrapping_sub(home) & mask >= at.wrapping_sub(hole) & mask { self.table[hole] = entry; hole = at }
            }
            self.table[hole] = 0;
            self.used -= 1;
            let taken = self.slots[i].take().map(|(_, v)| v);
            while let Some(None) = self.slots.last() { self.slots.pop(); }
            // Empty slots are cleaned up once they are more than half of the list.
            if self.slots.len() > 32 && self.slots.len() > 2 * self.used {
                let mut next = 0;
                let moved: Vec<u64> = self.slots.iter().map(|s| { if s.is_some() { next += 1 } next }).collect();
                for e in &mut self.table { if *e != 0 { *e = *e >> 32 << 32 | moved[(*e as u32 - 1) as usize] } }
                self.slots.retain(|s| s.is_some());
            }
            taken
        }
    }
    #[inline]
    pub fn map_get<'a, K: Key, V>(map: &'a Map<K, V>, key: &K) -> Option<&'a V> {
        let (_, i) = map.find(key, map.hash(key))?;
        map.slots[i].as_ref().map(|(_, v)| v)
    }
    pub fn map_has<K: Key, V>(map: &Map<K, V>, key: impl std::borrow::Borrow<K>) -> bool { map_get(map, key.borrow()).is_some() }
    pub fn map_size<K: Key, V>(map: &Map<K, V>) -> i64 { map.used as i64 }
    pub fn map_keys<K: Key, V>(map: &Map<K, V>) -> Vec<K> { map.slots.iter().flatten().map(|(k, _)| k.clone()).collect() }
    #[inline]
    pub fn map_set<K: Key, V>(map: &mut Map<K, V>, key: impl std::borrow::Borrow<K>, value: V) {
        let key = key.borrow();
        let hash = map.hash(key);
        if let Some((_, i)) = map.find(key, hash) {
            if let Some((_, v)) = &mut map.slots[i] { *v = value }
            return;
        }
        map.insert(key.clone(), hash, value)
    }
    pub fn map_take<K: Key, V>(map: &mut Map<K, V>, key: impl std::borrow::Borrow<K>) -> Option<V> { map.remove(key.borrow()) }
    pub fn map_delete<K: Key, V>(map: &mut Map<K, V>, key: impl std::borrow::Borrow<K>) -> bool { map_take(map, key).is_some() }
    pub fn map_clear<K: Key, V>(map: &mut Map<K, V>) { map.table.fill(0); map.slots.clear(); map.used = 0 }

    // Files, input and time

    type FileResult<T> = Result<T, [Str; 2]>;
    fn file<T>(path: &Str, result: std::io::Result<T>) -> FileResult<T> {
        result.map_err(|e| {
            let message = match e.kind() {
                std::io::ErrorKind::NotFound => "not found".to_string(),
                std::io::ErrorKind::PermissionDenied => "no permission".to_string(),
                std::io::ErrorKind::InvalidData => "not valid text".to_string(),
                _ => e.to_string(),
            };
            [path.clone(), Str::new(message)]
        })
    }
    pub fn readFile(path: &Str) -> FileResult<Str> { file(path, std::fs::read_to_string(path.as_str())).map(Str::new) }
    pub fn readBytes(path: &Str) -> FileResult<Vec<u8>> { file(path, std::fs::read(path.as_str())) }
    pub fn writeFile(path: &Str, text: &Str) -> FileResult<()> { file(path, std::fs::write(path.as_str(), text.as_str())) }
    pub fn writeBytes(path: &Str, bytes: &Vec<u8>) -> FileResult<()> { file(path, std::fs::write(path.as_str(), bytes)) }
    pub fn appendFile(path: &Str, text: &Str) -> FileResult<()> {
        let open = std::fs::OpenOptions::new().append(true).create(true).open(path.as_str());
        file(path, open.and_then(|mut f| f.write_all(text.as_str().as_bytes())))
    }
    pub fn deleteFile(path: &Str) -> FileResult<()> { file(path, std::fs::remove_file(path.as_str())) }
    pub fn renameFile(from: &Str, to: &Str) -> FileResult<()> { file(from, std::fs::rename(from.as_str(), to.as_str())) }
    /// The file has either all of the old text or all of the new text, even when the power fails.
    pub fn replaceFile(path: &Str, text: &Str) -> FileResult<()> {
        let part = format!("{}.{}.part", path, std::process::id());
        let write = || -> std::io::Result<()> {
            let mut f = std::fs::File::create(&part)?;
            f.write_all(text.as_bytes())?;
            f.sync_all()?;
            drop(f);
            std::fs::rename(&part, path.as_str())
        };
        let result = write();
        if result.is_err() { let _ = std::fs::remove_file(&part); }
        file(path, result)
    }
    pub fn makeFolder(path: &Str) -> FileResult<()> { file(path, std::fs::create_dir_all(path.as_str())) }
    pub fn deleteFolder(path: &Str) -> FileResult<()> { file(path, std::fs::remove_dir(path.as_str())) }
    pub fn environment(name: &Str) -> Option<Str> {
        let n = name.as_str();
        // Rust stops the program for names that no system allows.
        if n.is_empty() || n.contains(['=', '\0']) { return None }
        std::env::var_os(n).map(|v| Str::new(v.to_string_lossy().into_owned()))
    }
    pub fn runProgram(program: &Str, words: &Vec<Str>, input: &Str) -> FileResult<(i64, Str, Str)> {
        use std::process::{Command, Stdio};
        flush();
        let run = || -> std::io::Result<(i64, Str, Str)> {
            let mut child = Command::new(program.as_str()).args(words.iter().map(|w| w.as_str()))
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
            let (pipe, text) = (child.stdin.take(), input.as_str().to_string());
            // Written on the side, because the program may answer before it has read everything.
            let writing = std::thread::spawn(move || { if let Some(mut p) = pipe { let _ = p.write_all(text.as_bytes()); } });
            let done = child.wait_with_output()?;
            let _ = writing.join();
            let text = |b: Vec<u8>| Str::new(String::from_utf8_lossy(&b).into_owned());
            Ok((done.status.code().unwrap_or(-1) as i64, text(done.stdout), text(done.stderr)))
        };
        file(program, run())
    }
    pub fn listFolder(path: &Str) -> FileResult<Vec<Str>> {
        let read = || -> std::io::Result<Vec<Str>> {
            let mut names = Vec::new();
            for entry in std::fs::read_dir(path.as_str())? { names.push(Str::new(entry?.file_name().to_string_lossy().into_owned())) }
            names.sort();
            Ok(names)
        };
        file(path, read())
    }
    pub fn isFile(path: &Str) -> bool { std::path::Path::new(path.as_str()).is_file() }
    pub fn isFolder(path: &Str) -> bool { std::path::Path::new(path.as_str()).is_dir() }
    pub fn readLine() -> Option<Str> {
        flush();
        let mut bytes = Vec::new();
        if std::io::stdin().lock().read_until(b'\n', &mut bytes).ok()? == 0 { return None }
        if bytes.last() == Some(&b'\n') { bytes.pop(); }
        if bytes.last() == Some(&b'\r') { bytes.pop(); }
        Some(Str::new(String::from_utf8_lossy(&bytes).into_owned()))
    }
    pub fn programArguments() -> Vec<Str> { std::env::args_os().skip(1).map(|a| Str::new(a.to_string_lossy().into_owned())).collect() }
    pub fn now() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) }
    pub fn clock() -> f64 {
        static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
        START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64() * 1000.0
    }
    pub fn sleep(ms: i64) { flush(); std::thread::sleep(std::time::Duration::from_millis(ms.max(0) as u64)) }

    // Network

    type NetworkResult<T> = Result<T, [Str; 1]>;
    pub struct Server { listener: std::net::TcpListener, watched: RefCell<Option<(Arc<Watched>, Arc<Door>)>> }
    pub struct Connection { stream: std::net::TcpStream, watched: RefCell<Option<Arc<Watched>>> }

    /// Visitors who were let in and wait for the program. Without this they would wait in the
    /// queue of the system, and Windows turns people away when 128 are in there.
    struct Door { queue: Mutex<VecDeque<std::net::TcpStream>>, came: Condvar, left: Condvar }
    /// Each of them is an open file, and some systems allow a program only 1024.
    const MOST_AT_THE_DOOR: usize = 256;

    /// Something that a thread waits for, so that the program can wait for many things at once.
    /// The thread only looks. It never touches a value of the program.
    struct Watched { id: AtomicI64, told: Mutex<bool>, wake: Condvar, closed: AtomicBool }
    static READY: (Mutex<VecDeque<Arc<Watched>>>, Condvar) = (Mutex::new(VecDeque::new()), Condvar::new());

    fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

    impl Watched {
        /// Calls look again and again. Each time it returns, the program is told once,
        /// and nothing more happens until the program has used what is there.
        fn begin(id: i64, mut look: impl FnMut() + Send + 'static) -> std::io::Result<Arc<Watched>> {
            let w = Arc::new(Watched { id: AtomicI64::new(id), told: Mutex::new(false), wake: Condvar::new(), closed: AtomicBool::new(false) });
            let mine = w.clone();
            std::thread::Builder::new().stack_size(64 << 10).spawn(move || loop {
                look();
                if mine.closed.load(Relaxed) { return }
                *lock(&mine.told) = true;
                tell(&mine);
                let mut told = lock(&mine.told);
                while *told && !mine.closed.load(Relaxed) { told = mine.wake.wait(told).unwrap_or_else(|e| e.into_inner()) }
                if mine.closed.load(Relaxed) { return }
            })?;
            Ok(w)
        }
        fn used(&self) { *lock(&self.told) = false; self.wake.notify_one() }
        fn close(&self) { self.closed.store(true, Relaxed); self.used() }
    }
    impl Drop for Connection {
        fn drop(&mut self) {
            if let Some(w) = self.watched.get_mut() {
                w.close();
                // This also wakes the thread that looks at the connection.
                let _ = self.stream.shutdown(std::net::Shutdown::Both);
            }
        }
    }
    impl Drop for Server {
        fn drop(&mut self) {
            if let Some((w, door)) = self.watched.get_mut() {
                w.close();
                door.left.notify_one();
                // A visit from ourselves wakes the thread, which then closes the port.
                if let Ok(mut at) = self.listener.local_addr() {
                    if at.ip().is_unspecified() { at.set_ip(std::net::IpAddr::from([127, 0, 0, 1])) }
                    let _ = std::net::TcpStream::connect_timeout(&at, std::time::Duration::from_secs(1));
                }
            }
        }
    }

    fn is_late(e: &std::io::Error) -> bool { matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) }
    pub fn watch(connection: &Connection, id: i64) -> NetworkResult<()> {
        let mut watched = connection.watched.borrow_mut();
        if let Some(w) = &*watched { w.id.store(id, Relaxed); return Ok(()) }
        let stream = network(connection.stream.try_clone())?;
        // Data, the end and a broken connection all count: the next receive shows which it is.
        let look = move || while let Err(e) = stream.peek(&mut [0]) { if !is_late(&e) { break } };
        *watched = Some(network(Watched::begin(id, look))?);
        Ok(())
    }
    pub fn watchServer(server: &Server, id: i64) -> NetworkResult<()> {
        let mut watched = server.watched.borrow_mut();
        if let Some((w, _)) = &*watched { w.id.store(id, Relaxed); return Ok(()) }
        let listener = network(server.listener.try_clone())?;
        let w = Arc::new(Watched { id: AtomicI64::new(id), told: Mutex::new(false), wake: Condvar::new(), closed: AtomicBool::new(false) });
        let door = Arc::new(Door { queue: Mutex::new(VecDeque::new()), came: Condvar::new(), left: Condvar::new() });
        let (mine, place) = (w.clone(), door.clone());
        network(std::thread::Builder::new().stack_size(64 << 10).spawn(move || while !mine.closed.load(Relaxed) {
            match listener.accept() {
                Ok((c, _)) => {
                    let mut queue = lock(&place.queue);
                    // The wait ends now and then by itself, in case the server closes just before it starts.
                    while queue.len() >= MOST_AT_THE_DOOR && !mine.closed.load(Relaxed) {
                        queue = place.left.wait_timeout(queue, std::time::Duration::from_millis(100)).unwrap_or_else(|e| e.into_inner()).0;
                    }
                    queue.push_back(c);
                    // The program is told about one visitor at a time. See accept.
                    if queue.len() == 1 { tell(&mine) }
                    place.came.notify_one();
                }
                // For example too many open files. Trying again at once would keep a core busy.
                Err(_) => std::thread::sleep(std::time::Duration::from_millis(20)),
            }
        }))?;
        *watched = Some((w, door));
        Ok(())
    }
    fn tell(w: &Arc<Watched>) { lock(&READY.0).push_back(w.clone()); READY.1.notify_one(); }
    pub fn waitReady(ms: i64) -> Option<i64> {
        flush();
        let end = std::time::Instant::now() + std::time::Duration::from_millis(ms.clamp(0, 1 << 40) as u64);
        let mut ready = lock(&READY.0);
        loop {
            while let Some(w) = ready.pop_front() { if !w.closed.load(Relaxed) { return Some(w.id.load(Relaxed)) } }
            let left = end.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() { return None }
            ready = READY.1.wait_timeout(ready, left).unwrap_or_else(|e| e.into_inner()).0;
        }
    }
    pub fn setTimeLimit(connection: &Connection, ms: i64) -> NetworkResult<()> {
        let limit = if ms <= 0 { None } else { Some(std::time::Duration::from_millis(ms as u64)) };
        network(connection.stream.set_read_timeout(limit).and_then(|_| connection.stream.set_write_timeout(limit)))
    }
    fn connection(stream: std::net::TcpStream) -> Connection {
        // Small answers go out at once instead of waiting for more.
        let _ = stream.set_nodelay(true);
        Connection { stream, watched: RefCell::new(None) }
    }
    fn network<T>(result: std::io::Result<T>) -> NetworkResult<T> { result.map_err(|e| [if is_late(&e) { Str::Literal("it took too long") } else { Str::new(e.to_string()) }]) }
    fn port(value: i64) -> NetworkResult<u16> { u16::try_from(value).map_err(|_| [Str::new(format!("{} is not a port", value))]) }
    pub fn listen(host: &Str, at: i64) -> NetworkResult<Server> { network(std::net::TcpListener::bind((host.as_str(), port(at)?))).map(|listener| Server { listener, watched: RefCell::new(None) }) }
    pub fn accept(server: &Server) -> NetworkResult<Connection> {
        flush();
        if let Some((w, door)) = &*server.watched.borrow() {
            // The other thread already has the visitor, or will soon.
            let mut queue = lock(&door.queue);
            loop {
                let Some(c) = queue.pop_front() else {
                    queue = door.came.wait(queue).unwrap_or_else(|e| e.into_inner());
                    continue;
                };
                door.left.notify_one();
                // What was told before was about this visitor. Tell again only when there is another.
                lock(&READY.0).retain(|r| !Arc::ptr_eq(r, w));
                if !queue.is_empty() { tell(w) }
                return Ok(connection(c));
            }
        }
        network(server.listener.accept()).map(|(c, _)| connection(c))
    }
    pub fn connect(host: &Str, at: i64) -> NetworkResult<Connection> { network(std::net::TcpStream::connect((host.as_str(), port(at)?))).map(connection) }
    pub fn receive(connection: &Connection, most: i64) -> NetworkResult<Vec<u8>> {
        flush();
        let mut bytes = vec![0; most.clamp(0, 1 << 26) as usize];
        let length = network((&connection.stream).read(&mut bytes));
        if let Some(w) = &*connection.watched.borrow() { w.used() }
        let length = length?;
        bytes.truncate(length);
        Ok(bytes)
    }
    pub fn sendBytes(connection: &Connection, bytes: &Vec<u8>) -> NetworkResult<()> { network((&connection.stream).write_all(bytes)) }
    pub fn send(connection: &Connection, text: &Str) -> NetworkResult<()> { network((&connection.stream).write_all(text.as_str().as_bytes())) }
${unsafe ? raw : ""}${test ? testing : ""}
}
use rt::{Int, Nullable, Str};
`
}

/** Raw memory. Programs can only reach this from an `unsafe` block. */
const raw = String.raw`
    pub fn pointer_to<T>(place: &mut T) -> *mut T { place }
    pub fn pointer_to_items<T>(list: &mut Vec<T>) -> *mut T { list.as_mut_ptr() }
    pub fn nullPointer<T>() -> *mut T { std::ptr::null_mut() }
    pub unsafe fn load<T: Copy>(place: *mut T) -> T { unsafe { place.read_unaligned() } }
    pub unsafe fn store<T: Copy>(place: *mut T, value: T) { unsafe { place.write_unaligned(value) } }
    pub fn offset<T>(place: *mut T, by: i64) -> *mut T { place.wrapping_offset(by as isize) }
`

/** Runs tests, and tries promises with many generated values. */
const testing = String.raw`
    // Testing

    pub trait Sample: Clone {
        fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self;
        /// Simpler values to try when this one shows a problem.
        fn simpler(&self) -> Vec<Self>;
        fn show(&self) -> String;
    }

    macro_rules! sample_int { ($($t:ident)*) => { $(
        impl Sample for $t {
            fn sample(r: &mut Random, numbers: &[i64], _: u32) -> Self {
                match r.below(10) {
                    0 => 0,
                    1 => <$t>::MIN,
                    2 => <$t>::MAX,
                    3 => r.next() as $t,
                    4 => ((r.next() >> (r.below(63) + 1)) as i64) as $t,
                    5 | 6 if !numbers.is_empty() => {
                        let near = numbers[r.below(numbers.len() as u64) as usize].wrapping_add(r.below(5) as i64 - 2);
                        <$t>::try_from(near).unwrap_or(near as $t)
                    }
                    _ => (r.below(41) as i64 - 20) as $t,
                }
            }
            fn simpler(&self) -> Vec<Self> {
                let v = *self as i128;
                let mut list = Vec::new();
                // From large steps to small ones, so that the exact limit is found quickly.
                for c in std::iter::once(0).chain((1..=<$t>::BITS).map(|k| v - v / (1i128 << k))).chain([v - v.signum()]) {
                    if c.abs() < v.abs() { if let Ok(c) = <$t>::try_from(c) { if !list.contains(&c) { list.push(c) } } }
                }
                if v < 0 { if let Ok(c) = <$t>::try_from(-v) { list.push(c) } }
                list
            }
            fn show(&self) -> String { self.to_string() }
        }
    )* } }
    sample_int!(i8 i16 i32 i64 u8 u16 u32 u64);

    macro_rules! sample_float { ($($t:ident)*) => { $(
        impl Sample for $t {
            fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self {
                match r.below(12) {
                    0 => 0.0,
                    1 => <$t>::MAX,
                    2 => <$t>::MIN,
                    3 => <$t>::INFINITY,
                    4 => <$t>::NAN,
                    5 => <$t>::MIN_POSITIVE,
                    6 | 7 => i64::sample(r, numbers, size) as $t,
                    _ => ((r.below(4001) as f64 - 2000.0) / 100.0) as $t,
                }
            }
            fn simpler(&self) -> Vec<Self> {
                let mut list = Vec::new();
                for c in [0.0, 1.0, self.trunc(), self / 2.0] { if c.abs() < self.abs() || (self.is_nan() && c == 0.0) { list.push(c) } }
                if *self < 0.0 { list.push(-self) }
                list
            }
            fn show(&self) -> String { Float(*self).to_string() }
        }
    )* } }
    sample_float!(f32 f64);

    impl Sample for bool {
        fn sample(r: &mut Random, _: &[i64], _: u32) -> Self { r.below(2) == 1 }
        fn simpler(&self) -> Vec<Self> { if *self { vec![false] } else { vec![] } }
        fn show(&self) -> String { self.to_string() }
    }
    impl Sample for Str {
        fn sample(r: &mut Random, _: &[i64], size: u32) -> Self {
            let pieces = ["a", "b", "Z", "0", "7", " ", "\n", "\"", "\\", ",", "-", ".", "{", "é", "日", "😀"];
            let length = r.below(size as u64 * 3 + 1);
            Str::new((0..length).map(|_| pieces[r.below(pieces.len() as u64) as usize]).collect())
        }
        fn simpler(&self) -> Vec<Self> {
            let all: Vec<char> = self.as_str().chars().collect();
            let mut list = Vec::new();
            if !all.is_empty() { list.push(Str::Literal("")); list.push(Str::new(all[..all.len() / 2].iter().collect())) }
            for i in 0..all.len().min(20) {
                let mut some = all.clone();
                some.remove(i);
                list.push(Str::new(some.iter().collect()));
                if all[i] != 'a' { some.insert(i, 'a'); list.push(Str::new(some.iter().collect())) }
            }
            list
        }
        fn show(&self) -> String { format!("{:?}", self.as_str()) }
    }
    impl<T: Sample> Sample for Vec<T> {
        fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self {
            let length = r.below(size as u64 * 2 + 1);
            (0..length).map(|_| T::sample(r, numbers, size / 2)).collect()
        }
        fn simpler(&self) -> Vec<Self> {
            let mut list = Vec::new();
            if !self.is_empty() { list.push(Vec::new()); list.push(self[..self.len() / 2].to_vec()); list.push(self[self.len() / 2..].to_vec()) }
            for i in 0..self.len().min(20) {
                let mut less = self.clone();
                less.remove(i);
                list.push(less);
                for item in self[i].simpler() { let mut other = self.clone(); other[i] = item; list.push(other) }
            }
            list.retain(|l| l.len() < self.len() || !self.is_empty());
            list
        }
        fn show(&self) -> String { format!("[{}]", self.iter().map(|i| i.show()).collect::<Vec<_>>().join(", ")) }
    }
    impl<T: Sample> Sample for Option<T> {
        fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self {
            if size == 0 || r.below(3) == 0 { None } else { Some(T::sample(r, numbers, size - 1)) }
        }
        fn simpler(&self) -> Vec<Self> {
            match self { None => vec![], Some(v) => std::iter::once(None).chain(v.simpler().into_iter().map(Some)).collect() }
        }
        fn show(&self) -> String { self.as_ref().map_or("null".to_string(), |v| v.show()) }
    }
    impl<T: Sample> Sample for Box<T> {
        fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self { Box::new(T::sample(r, numbers, size)) }
        fn simpler(&self) -> Vec<Self> { (**self).simpler().into_iter().map(Box::new).collect() }
        fn show(&self) -> String { (**self).show() }
    }
    impl<C: Contents + Sample> Sample for Deep<C> {
        fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self { Deep(C::sample(r, numbers, size)) }
        fn simpler(&self) -> Vec<Self> { self.0.simpler().into_iter().map(Deep).collect() }
        fn show(&self) -> String { self.0.show() }
    }
    impl<K: Key + Sample, V: Sample> Sample for Map<K, V> {
        fn sample(r: &mut Random, numbers: &[i64], size: u32) -> Self {
            let mut map = Map::default();
            for _ in 0..r.below(size as u64 * 2 + 1) { let k = K::sample(r, numbers, size / 2); map_set(&mut map, k, V::sample(r, numbers, size / 2)) }
            map
        }
        fn simpler(&self) -> Vec<Self> {
            map_keys(self).into_iter().take(20).map(|k| { let mut less = self.clone(); map_delete(&mut less, k); less }).collect()
        }
        fn show(&self) -> String {
            format!("Map {{{}}}", self.slots.iter().flatten().map(|(k, v)| format!("{}: {}", k.show(), v.show())).collect::<Vec<_>>().join(", "))
        }
    }

    fn attempt(run: impl FnOnce()) -> Option<Stopped> {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run));
        LEVEL.with(|l| l.set(0));
        result.err().map(|e| match e.downcast::<Stopped>() {
            Ok(s) => *s,
            Err(_) => Stopped { code: "L0902", message: "the program stopped for an unknown reason".to_string(), at: String::new() },
        })
    }

    pub struct Report { failed: u32, passed: u32 }

    pub fn run_tests(run: fn(&mut Report)) {
        std::panic::set_hook(Box::new(|_| {}));
        let mut report = Report { failed: 0, passed: 0 };
        run(&mut report);
        print(format_args!("\n{} passed, {} failed", report.passed, report.failed));
        if report.failed > 0 { flush(); std::process::exit(1) }
    }

    impl Report {
        fn problem(&mut self, name: &str, s: &Stopped, extra: &str) {
            self.failed += 1;
            print(format_args!("failed  {}\n        error {}: {}\n        {}{}", name, s.code, s.message, s.at, extra));
        }
        pub fn test(&mut self, name: &str, run: fn()) {
            match attempt(run) {
                None => { self.passed += 1; print(format_args!("ok      {}", name)) }
                Some(s) => self.problem(name, &s, ""),
            }
        }
        pub fn skip(&mut self, name: &str, why: &str) { print(format_args!("skipped {}: {}", name, why)) }
        pub fn promise<P: Sample>(&mut self, name: &str, numbers: &[i64], accepts: fn(&P) -> bool, run: fn(P), call: fn(&P) -> String) {
            let mut r = Random(name.bytes().fold(7, |h, b| h.wrapping_mul(31).wrapping_add(b as u64)));
            let accepted = |p: &P| { let mut yes = false; attempt(|| yes = accepts(p)).is_none() && yes };
            let started = std::time::Instant::now();
            let mut tried = 0;
            for i in 0..50_000u32 {
                if tried == 1000 || (tried > 0 && started.elapsed().as_secs() >= 5) { break }
                let value = P::sample(&mut r, numbers, (i / 100 + 1).min(8));
                if !accepted(&value) { continue }
                tried += 1;
                let copy = value.clone();
                let Some(mut problem) = attempt(move || run(copy)) else { continue };
                // Look for the simplest value that still shows the same problem.
                let mut smallest = value;
                let mut steps = 0;
                'simpler: while steps < 2000 {
                    for next in smallest.simpler() {
                        steps += 1;
                        if !accepted(&next) { continue }
                        let copy = next.clone();
                        if let Some(p) = attempt(move || run(copy)) {
                            if p.code == problem.code { problem = p; smallest = next; continue 'simpler }
                        }
                    }
                    break;
                }
                return self.problem(name, &problem, &format!("\n        smallest example: {}", call(&smallest)));
            }
            if tried == 0 { return self.skip(name, "no generated values were accepted by its requires") }
            self.passed += 1;
            print(format_args!("ok      {} ({} generated inputs)", name, tried));
        }
    }
`
