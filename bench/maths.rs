fn steps(start: i64) -> i64 {
    let mut n = start;
    let mut count = 0;
    while n != 1 {
        if n % 2 == 0 { n /= 2 } else { n = n * 3 + 1 }
        count += 1;
    }
    count
}

fn main() {
    let mut best = 0;
    let mut best_start = 0;
    for i in 1..2_000_000i64 {
        let count = steps(i);
        if count > best {
            best = count;
            best_start = i;
        }
    }
    println!("{} {}", best_start, best);
}
