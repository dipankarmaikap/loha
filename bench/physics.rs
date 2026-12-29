struct Body { x: f64, y: f64, z: f64, vx: f64, vy: f64, vz: f64, mass: f64 }

fn step(bodies: &mut Vec<Body>, time: f64) {
    let count = bodies.len();
    for i in 0..count {
        for j in i + 1..count {
            let dx = bodies[i].x - bodies[j].x;
            let dy = bodies[i].y - bodies[j].y;
            let dz = bodies[i].z - bodies[j].z;
            let square = dx * dx + dy * dy + dz * dz + 0.01;
            let pull = time / (square * square.sqrt());
            let mi = bodies[i].mass * pull;
            let mj = bodies[j].mass * pull;
            bodies[i].vx -= dx * mj;
            bodies[i].vy -= dy * mj;
            bodies[i].vz -= dz * mj;
            bodies[j].vx += dx * mi;
            bodies[j].vy += dy * mi;
            bodies[j].vz += dz * mi;
        }
    }
    for b in bodies.iter_mut() {
        b.x += time * b.vx;
        b.y += time * b.vy;
        b.z += time * b.vz;
    }
}

fn energy(bodies: &Vec<Body>) -> f64 {
    let mut total = 0.0;
    for b in bodies { total += b.mass * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) / 2.0 }
    total
}

fn main() {
    let mut bodies = Vec::new();
    for i in 0..5 {
        let n = i as f64;
        bodies.push(Body { x: n * 1.5, y: n * n * 0.3, z: 2.0 - n, vx: 0.1 * n, vy: 0.0, vz: 0.05, mass: 1.0 + n });
    }
    for _ in 0..5_000_000 { step(&mut bodies, 0.001) }
    println!("{}", energy(&bodies));
}
