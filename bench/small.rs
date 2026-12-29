#[derive(Clone)] struct P { x: i64, name: String }
fn main() {
    let mut sum = 0;
    for i in 0..3000000i64 {
        let s = format!("n{}", i); let t = s[1..].to_string();
        let p = P { x: t.len() as i64, name: t }; let q = p.clone();
        sum += q.x + q.name.len() as i64;
    }
    println!("{}", sum);
}
