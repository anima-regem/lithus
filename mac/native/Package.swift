// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "Lithus",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "LithusCore", targets: ["LithusCore"]),
        .executable(name: "LithusApp", targets: ["LithusApp"]),
    ],
    targets: [
        .target(name: "LithusCore"),
        .executableTarget(name: "LithusApp", dependencies: ["LithusCore"]),
        .testTarget(name: "LithusCoreTests", dependencies: ["LithusCore"]),
        .testTarget(name: "LithusAppTests", dependencies: ["LithusApp", "LithusCore"]),
    ]
)
