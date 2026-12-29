fn main() {
    let text = "some words, and 12 numbers 345; (more) text\n".repeat(200000);
    let (mut digits, mut words, mut inside) = (0i64, 0i64, false);
    let b = text.as_bytes();
    for _ in 0..10 { for i in 0..b.len() {
        let c = b[i];
        if c >= b'0' && c <= b'9' { digits += 1 }
        let letter = c >= b'a' && c <= b'z';
        if letter && !inside { words += 1 }
        inside = letter;
    } }
    println!("{} {}", digits, words);
}
