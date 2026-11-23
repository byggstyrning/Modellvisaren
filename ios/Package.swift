// swift-tools-version: 5.9

// The app's core (Modellvisaren.swiftpm/Core: plain Foundation, no Apple-only framework),
// compiled and tested on Linux with Swift's own toolchain - the app itself is built on an
// iPad, where there is no test runner. The same source files as the app's, not a copy:
//
//   ios/check.sh            (in the swift image: swift build && swift test)
//
// TestHTTP is a small HTTP server for the tests, standing in for the Modellvisaren server
// and, later, letting a browser talk to the core the way the app's web view does.

import PackageDescription

let package = Package(
    name: "ModellvisarenCheck",
    products: [
        .executable(name: "core-host", targets: ["CoreHost"]),
    ],
    targets: [
        .target(name: "Core", path: "Modellvisaren.swiftpm/Core"),
        .target(name: "TestHTTP", path: "Tests/TestHTTP"),
        .executableTarget(name: "CoreHost", dependencies: ["Core", "TestHTTP"], path: "Tests/CoreHost"),
        .testTarget(name: "CoreTests", dependencies: ["Core", "TestHTTP"], path: "Tests/CoreTests"),
    ]
)
