// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BSignalR",
    platforms: [
        .iOS(.v15),
        .macOS(.v13),
        .macCatalyst(.v15),
    ],
    products: [
        .library(name: "BSignalR", targets: ["BSignalR"]),
    ],
    targets: [
        .binaryTarget(
            name: "BSignalRCore",
            path: "../dist/BSignalRCore.xcframework"
        ),
        .target(
            name: "CBSignalR",
            dependencies: ["BSignalRCore"],
            publicHeadersPath: "include"
        ),
        .target(
            name: "BSignalR",
            dependencies: ["CBSignalR"]
        ),
    ]
)
