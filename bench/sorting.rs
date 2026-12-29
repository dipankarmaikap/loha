#[derive(Clone)] struct Row { key: i64, name: String }
fn main() {
    let mut rows = Vec::new(); let mut seed: i64 = 1;
    for _ in 0..1000000 { seed = (seed * 1103515245 + 12345) & 0x7fffffff; rows.push(Row { key: seed >> 3, name: "x".to_string() }); }
    rows.sort_by(|a, b| a.key.cmp(&b.key));
    println!("{} {}", rows[0].key, rows[999999].key); assert!(rows[5].name == "x");
}
