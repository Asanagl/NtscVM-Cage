#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ntscvm_cage_tauri_lib::run();
}
