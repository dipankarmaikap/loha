struct Tree { left: Option<Box<Tree>>, right: Option<Box<Tree>> }

fn build(depth: i64) -> Tree {
    if depth == 0 { return Tree { left: None, right: None } }
    Tree { left: Some(Box::new(build(depth - 1))), right: Some(Box::new(build(depth - 1))) }
}

fn count(tree: &Tree) -> i64 {
    let mut total = 1;
    if let Some(left) = &tree.left { total += count(left) }
    if let Some(right) = &tree.right { total += count(right) }
    total
}

fn main() {
    let mut total = 0;
    for _ in 0..30 {
        let tree = build(16);
        total += count(&tree);
    }
    println!("{}", total);
}
