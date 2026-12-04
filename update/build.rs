fn main() {
    println!("cargo:rerun-if-env-changed=FABER_PACKAGED_VERSION");
}
