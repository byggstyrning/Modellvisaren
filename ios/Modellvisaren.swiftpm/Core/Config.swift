// The server's address the app starts with. Empty in the repository: ios/package.sh writes
// the real one into the package it builds for the iPad, from a file outside the repository,
// and the app's start page lets it be typed in.
public enum Config {
    public static let defaultServer = ""
}
