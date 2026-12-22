use std::{fs, path::Path};

fn main() {
    // The standalone sidecar uses EINVOICE_DESKTOP_RESOURCE_DIR to find these
    // public validation assets on disk; libxml cannot resolve Bun virtual paths.
    let source = Path::new("../../../packages/zugferd-adapter/node_modules/@stafyniaksacha/facturx/dist/shared/xsd/facturx/en16931");
    let destination = Path::new("target/desktop-resources/xsd/facturx/en16931");
    println!("cargo:rerun-if-changed={}", source.display());
    fs::create_dir_all(destination).expect("create desktop schema directory");
    for name in [
        "Factur-X_1.09_EN16931.xsd",
        "Factur-X_1.09_EN16931_urn_un_unece_uncefact_data_standard_QualifiedDataType_100.xsd",
        "Factur-X_1.09_EN16931_urn_un_unece_uncefact_data_standard_ReusableAggregateBusinessInformationEntity_100.xsd",
        "Factur-X_1.09_EN16931_urn_un_unece_uncefact_data_standard_UnqualifiedDataType_100.xsd",
        "FACTUR-X_EN16931.sef.json.gz",
        "FACTUR-X_EN16931_codedb.xml",
    ] {
        let schema = source.join(name);
        println!("cargo:rerun-if-changed={}", schema.display());
        fs::copy(schema, destination.join(name)).expect("copy required Factur-X schema asset");
    }
    tauri_build::build()
}
