import UIKit

@main
@MainActor
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var model: AppModel?
    var startupError: String?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        do { model = try AppModel() }
        catch { startupError = "앱을 시작할 수 없습니다. 기존 라이브러리를 보존했습니다.\n\(error.localizedDescription)" }
        return true
    }
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "BandMixer", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self; return configuration
    }
    func applicationDidReceiveMemoryWarning(_ application: UIApplication) {
        model?.jobs.didReceiveMemoryWarning()
    }
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard let downloads = model?.jobs.backgroundDownloads else { completionHandler(); return }
        downloads.handleEvents(identifier: identifier, completion: completionHandler)
    }
}
@MainActor
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene, let app = UIApplication.shared.delegate as? AppDelegate else { return }
        let window = UIWindow(windowScene: scene)
        if let model = app.model { window.rootViewController = WebController(model: model) }
        else {
            let controller = UIViewController(); let label = UILabel()
            label.text = app.startupError; label.numberOfLines = 0; label.frame = scene.coordinateSpace.bounds.insetBy(dx: 24, dy: 24)
            controller.view.backgroundColor = .systemBackground; controller.view.addSubview(label); window.rootViewController = controller
        }
        self.window = window; window.makeKeyAndVisible()
    }
    func sceneDidEnterBackground(_ scene: UIScene) { (UIApplication.shared.delegate as? AppDelegate)?.model?.jobs.didEnterBackground() }
    func sceneDidBecomeActive(_ scene: UIScene) {
        (window?.rootViewController as? WebController)?.refreshViewportAfterActivation()
        (UIApplication.shared.delegate as? AppDelegate)?.model?.pageReady()
    }
}
