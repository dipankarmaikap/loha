fn make(size: usize, seed: f64) -> Vec<Vec<f64>> {
    let mut rows = Vec::new();
    for i in 0..size {
        let mut row = Vec::new();
        for j in 0..size {
            row.push(seed * (i as f64 - j as f64) * (i + j) as f64 / size as f64);
        }
        rows.push(row);
    }
    rows
}

fn multiply(a: &Vec<Vec<f64>>, b: &Vec<Vec<f64>>) -> Vec<Vec<f64>> {
    let size = a.len();
    let mut out = vec![vec![0.0; size]; size];
    for i in 0..size {
        for k in 0..size {
            let x = a[i][k];
            for j in 0..size {
                out[i][j] += x * b[k][j];
            }
        }
    }
    out
}

fn main() {
    let size = 700;
    let a = make(size, 1.0);
    let b = make(size, 2.0);
    let mut sum = 0.0;
    for round in 0..1 {
        let c = multiply(&a, &b);
        sum += c[size / 2][size / 2] + c[round][3];
    }
    println!("{}", sum);
}
