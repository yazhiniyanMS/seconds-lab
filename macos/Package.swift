// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "BrainOS",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "BrainOS", path: "Sources/BrainOS", swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
