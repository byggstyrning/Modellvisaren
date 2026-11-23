import SwiftUI

/// Modellvisaren for iPhone and iPad: the web version's page in a web view (WebShell.swift),
/// with the models it fetches from the server kept on the device (Core/).
@main
struct ModellvisarenApp: App {
    var body: some Scene {
        WindowGroup {
            WebShell()
                .ignoresSafeArea()
        }
    }
}
