use std::io::Write;
fn main() { let mut o = std::io::BufWriter::new(std::io::stdout().lock()); for i in 0..1500000i64 { writeln!(o, "line {} of text", i).unwrap(); } }
