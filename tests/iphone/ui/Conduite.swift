import XCTest

/// L'app dans le vrai Safari d'un iPhone simulé, qui roule à 144 km/h sur une autoroute limitée à 130.
/// La route est donnée au simulateur par run.sh ; les photos de l'écran sont prises par lui aussi.
final class Conduite: XCTestCase {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func note(_ s: String) { print("ESSAI \(s)") }

    /// Accepte les demandes de position, d'où qu'elles viennent.
    func allow(_ app: XCUIApplication) {
        for a in [app, home] {
            for name in ["Allow While Using App", "Allow", "Allow Once", "OK"] {
                let b = a.alerts.buttons[name].firstMatch
                if b.exists { note("autorise : \(a.alerts.firstMatch.label) -> \(name)"); b.tap() }
            }
        }
    }

    /// Démarre et suit l'affichage ; rend la dernière phrase lue à l'écran.
    func drive(_ app: XCUIApplication, seconds: Double) -> [String] {
        let go = app.buttons["Démarrer"].firstMatch
        if !go.waitForExistence(timeout: 40) {
            note("bouton Démarrer illisible : touché à sa place")            // l'écran se lit alors sur les photos
            home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.523)).tap()
        }
        for _ in 0..<4 where go.exists { go.tap(); Thread.sleep(forTimeInterval: 2) }      // le premier toucher ferme les bulles d'aide de Safari
        var seen: [String] = []
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            allow(app)
            let screen = app.images.matching(NSPredicate(format: "label CONTAINS 'limite'")).firstMatch
            let status = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'GPS' OR label CONTAINS 'son est' OR label CONTAINS 'osition' OR label CONTAINS 'verrouillage'")).firstMatch
            func label(_ e: XCUIElement) -> String? { e.exists ? (try? e.snapshot())?.label : nil }      // un texte peut disparaître entre les deux
            let line = (label(screen) ?? "—") + " | " + (label(status) ?? "")
            if line != seen.last { seen.append(line); note(line) }
            Thread.sleep(forTimeInterval: 1)
        }
        return seen
    }

    func testSafari() {
        continueAfterFailure = false
        safari.launch()
        XCUIDevice.shared.system.open(URL(string: "http://localhost:8000/app/")!)
        let seen = drive(safari, seconds: 45)
        XCTAssertTrue(seen.contains { $0.hasPrefix("14") && $0.contains("km/h, limite 130 | ") }, "\(seen)")
    }

    /// Posée sur l'écran d'accueil, puis ouverte de là.
    func testAccueil() {
        continueAfterFailure = false
        safari.activate()
        XCUIDevice.shared.system.open(URL(string: "http://localhost:8000/app/")!)
        let title = safari.staticTexts["Alerte vitesse"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 40), "page absente")
        Thread.sleep(forTimeInterval: 3)
        for _ in 0..<2 { safari.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.2)).tap(); Thread.sleep(forTimeInterval: 1) }          // ferme les bulles d'aide de Safari
        var share = safari.buttons["ShareButton"].firstMatch
        if !share.waitForExistence(timeout: 3) {
            let more = safari.buttons.matching(NSPredicate(format: "label IN {'More', 'Page Menu'} OR identifier CONTAINS 'More'")).firstMatch
            if more.waitForExistence(timeout: 5) { more.tap() }
            share = safari.buttons["Share"].firstMatch
        }
        guard share.waitForExistence(timeout: 5) else { note(safari.debugDescription); return XCTFail("pas de bouton de partage") }
        share.tap()
        let add = safari.descendants(matching: .any)["Add to Home Screen"].firstMatch
        for _ in 0..<4 where !(add.exists && add.isHittable) { Thread.sleep(forTimeInterval: 1); safari.swipeUp() }
        guard add.exists else { note(safari.debugDescription); return XCTFail("pas de « Add to Home Screen »") }
        add.tap()
        let done = safari.buttons["Add"].firstMatch
        guard done.waitForExistence(timeout: 10) else { note(safari.debugDescription); return XCTFail("pas de bouton Add") }
        let tip = safari.buttons["Continue"].firstMatch                // l'aide du clavier, qui recouvre l'écran la première fois
        if tip.waitForExistence(timeout: 5) { tip.tap(); Thread.sleep(forTimeInterval: 1) }
        for _ in 0..<15 where done.exists {                             // gris tant que l'icône n'est pas lue
            if done.isEnabled { done.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
            Thread.sleep(forTimeInterval: 2)
        }
        let icon = home.icons["Alerte vitesse"].firstMatch
        XCTAssertTrue(icon.waitForExistence(timeout: 15), "pas d'icône")
        for _ in 0..<3 where !icon.isHittable { home.swipeLeft(); Thread.sleep(forTimeInterval: 2) }      // sur une autre page d'icônes
        icon.tap()
        // Une app posée sur l'écran d'accueil est affichée par « Web ».
        let web = XCUIApplication(bundleIdentifier: "com.apple.webapp")
        let seen = drive(web, seconds: 40)
        XCTAssertTrue(seen.contains { $0.hasPrefix("14") && $0.contains("km/h, limite 130 | ") }, "\(seen)")
    }
}
