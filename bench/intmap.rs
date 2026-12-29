use std::collections::HashMap;
fn main() {
    let mut m: HashMap<i64, i64> = HashMap::new(); let mut seed: i64 = 1;
    for _ in 0..3000000 { seed = (seed * 1103515245 + 12345) & 0x7fffffff; *m.entry((seed >> 4) % 200000).or_insert(0) += 1; }
    println!("{} {}", m.len(), m.values().max().unwrap());
}
