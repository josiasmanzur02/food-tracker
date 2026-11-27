import AVFoundation
import UIKit

final class FoodBarcodeScanner: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "calorietrack.barcode-camera")
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private var reply: ((Any?, String?) -> Void)?
    private var didStart = false

    init(reply: @escaping (Any?, String?) -> Void) {
        self.reply = reply
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)

        var configuration = UIButton.Configuration.filled()
        configuration.title = "Cancel"
        configuration.baseBackgroundColor = UIColor.black.withAlphaComponent(0.8)
        configuration.baseForegroundColor = .white
        let cancel = UIButton(configuration: configuration, primaryAction: UIAction { [weak self] _ in
            self?.finish()
        })

        let hint = UILabel()
        hint.text = "Point the camera at the barcode on the package."
        hint.textColor = .white
        hint.backgroundColor = UIColor.black.withAlphaComponent(0.8)
        hint.font = .preferredFont(forTextStyle: .body)
        hint.adjustsFontForContentSizeCategory = true
        hint.numberOfLines = 0
        hint.textAlignment = .center

        cancel.translatesAutoresizingMaskIntoConstraints = false
        hint.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(cancel)
        view.addSubview(hint)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            cancel.topAnchor.constraint(equalTo: safe.topAnchor, constant: 12),
            cancel.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            cancel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            hint.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 24),
            hint.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -24),
            hint.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -28),
            hint.heightAnchor.constraint(greaterThanOrEqualToConstant: 52)
        ])
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !didStart else { return }
        didStart = true
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            configureCamera()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    if granted { self?.configureCamera() }
                    else { self?.finish(error: "Camera access was denied.") }
                }
            }
        default:
            finish(error: "Camera access is disabled.")
        }
    }

    private func configureCamera() {
        guard reply != nil else { return }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else {
            finish(error: "A camera is unavailable.")
            return
        }
        session.sessionPreset = .high
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            finish(error: "Barcode scanning is unavailable.")
            return
        }
        session.addOutput(output)
        let types: [AVMetadataObject.ObjectType] = [.ean8, .ean13, .upce, .itf14]
        let availableTypes = types.filter { output.availableMetadataObjectTypes.contains($0) }
        guard !availableTypes.isEmpty else {
            finish(error: "Barcode scanning is unavailable.")
            return
        }
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = availableTypes
        NotificationCenter.default.addObserver(self, selector: #selector(cameraFailed),
            name: AVCaptureSession.runtimeErrorNotification, object: session)
        sessionQueue.async { [session] in session.startRunning() }
    }

    @objc private func cameraFailed() {
        DispatchQueue.main.async { [weak self] in self?.finish(error: "The camera stopped.") }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject],
                        from connection: AVCaptureConnection) {
        for case let barcode as AVMetadataMachineReadableCodeObject in metadataObjects {
            if let code = barcode.stringValue {
                finish(result: ["code": code, "isUpce": barcode.type == .upce])
                return
            }
        }
    }

    private func finish(result: [String: Any]? = nil, error: String? = nil) {
        guard let reply else { return }
        self.reply = nil
        NotificationCenter.default.removeObserver(self)
        sessionQueue.async { [session] in
            if session.isRunning { session.stopRunning() }
        }
        dismiss(animated: true) { reply(error == nil ? (result as Any? ?? NSNull()) : nil, error) }
    }
}
