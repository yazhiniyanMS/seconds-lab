// swift-tools-version:6.0
import PackageDescription

// BrainSyncKit: the sync protocol for Apple platforms (CryptoKit + URLSession), byte-compatible with the desktop.
let package = Package(
    name: "BrainSyncKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "BrainSyncKit", targets: ["BrainSyncKit"])],
    targets: [
        .target(name: "BrainSyncKit", swiftSettings: [.swiftLanguageMode(.v5)]),
        .testTarget(name: "BrainSyncKitTests", dependencies: ["BrainSyncKit"], swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
