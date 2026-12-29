use std::collections::HashMap; use std::fmt::Write;
fn main() {
    let mut text = String::new(); let mut seed: i64 = 1;
    for _ in 0..600000 { seed = (seed * 1103515245 + 12345) & 0x7fffffff; write!(text, "w{} ", (seed >> 8) % 50000).unwrap(); }
    let mut counts: HashMap<&str, i64> = HashMap::new();
    for w in text.split(' ') { *counts.entry(w).or_insert(0) += 1; }
    let mut total = 0; for (k, n) in &counts { total += n * k.len() as i64; }
    println!("{} {}", counts.len(), total);
}
