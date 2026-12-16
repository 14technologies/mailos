import UIKit

/// First launch: asks once for the MailOS address.
final class SetupViewController: UIViewController, UITextFieldDelegate {
    private let field = UITextField()
    private let button = UIButton(type: .system)
    private let errorLabel = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let logo = UIImageView(image: UIImage(named: "Logo"))
        logo.contentMode = .scaleAspectFit
        logo.layer.cornerRadius = 15
        logo.clipsToBounds = true
        logo.widthAnchor.constraint(equalToConstant: 64).isActive = true
        logo.heightAnchor.constraint(equalToConstant: 64).isActive = true

        let title = UILabel()
        title.text = "Welcome to MailOS"
        title.font = .systemFont(ofSize: 28, weight: .semibold)
        title.adjustsFontForContentSizeCategory = true

        let intro = UILabel()
        intro.text = "Enter the address you use to open MailOS in your browser. You only do this once."
        intro.font = .preferredFont(forTextStyle: .body)
        intro.textColor = .secondaryLabel
        intro.numberOfLines = 0

        let label = UILabel()
        label.text = "MailOS address"
        label.font = .systemFont(ofSize: 13, weight: .semibold)

        field.text = Server.current?.host ?? Server.defaultAddress
        field.placeholder = "mail.yourcompany.com"
        field.borderStyle = .roundedRect
        field.keyboardType = .URL
        field.textContentType = .URL
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.returnKeyType = .go
        field.clearButtonMode = .whileEditing
        field.delegate = self
        field.heightAnchor.constraint(equalToConstant: 46).isActive = true
        field.accessibilityLabel = "MailOS address"

        errorLabel.textColor = .systemRed
        errorLabel.font = .preferredFont(forTextStyle: .footnote)
        errorLabel.numberOfLines = 0

        var config = UIButton.Configuration.filled()
        config.baseBackgroundColor = .label
        config.baseForegroundColor = .systemBackground
        config.cornerStyle = .large
        config.title = "Continue"
        button.configuration = config
        button.heightAnchor.constraint(equalToConstant: 48).isActive = true
        button.addTarget(self, action: #selector(connect), for: .touchUpInside)

        let note = UILabel()
        note.text = "Your mail stays on your MailOS server. To change the address later, touch and hold the MailOS icon on your Home Screen."
        note.font = .preferredFont(forTextStyle: .caption1)
        note.textColor = .tertiaryLabel
        note.numberOfLines = 0

        let logoRow = UIStackView(arrangedSubviews: [logo, UIView()])
        let stack = UIStackView(arrangedSubviews: [logoRow, title, intro, label, field, errorLabel, button, note])
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 10
        stack.setCustomSpacing(20, after: logoRow)
        stack.setCustomSpacing(4, after: title)
        stack.setCustomSpacing(24, after: intro)
        stack.setCustomSpacing(6, after: label)
        stack.setCustomSpacing(22, after: button)

        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let guide = view.readableContentGuide
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -8),
            stack.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor, constant: -30),
        ])
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        connect()
        return true
    }

    @objc private func connect() {
        errorLabel.text = nil
        let url: URL
        do {
            url = try Server.normalize(field.text ?? "")
        } catch {
            errorLabel.text = error.localizedDescription
            return
        }
        setBusy(true)
        Task { @MainActor in
            do {
                try await Server.check(url)
                Server.save(url)
                (UIApplication.shared.delegate as? AppDelegate)?.showStart()
            } catch {
                errorLabel.text = error.localizedDescription
                setBusy(false)
            }
        }
    }

    private func setBusy(_ busy: Bool) {
        button.isEnabled = !busy
        button.configuration?.showsActivityIndicator = busy
        button.configuration?.title = busy ? "Connecting…" : "Continue"
        field.isEnabled = !busy
    }
}
