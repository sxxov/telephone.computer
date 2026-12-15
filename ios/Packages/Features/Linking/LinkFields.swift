import CoreClient
import DesignSystem
import SwiftUI

/// LinkFields draws a user-input step's fields, each by its type: the keyboard and the system's autofill that suit it,
/// a phone number with its dial code at the field's start, a password hidden, and a choice as a menu of its options.
/// Why the last submission failed, as the core gives it, sits on the last field. What is typed goes to the model, in
/// memory only.
struct LinkFields: View {
    @Bindable var model: LinkFlowModel
    let fields: [LinkField]
    let error: String
    let disabled: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Layout.section) {
            ForEach(fields, id: \.id) { field in
                // The failure belongs to the step, so it sits on the step's last field, in its helper's place.
                let failure = field.id == fields.last?.id ? error : ""
                VStack(alignment: .leading, spacing: Tokens.Layout.item) {
                    Text(field.name)
                        .font(Tokens.Typography.supportingStrong)
                        .foregroundStyle(.textPrimary)
                    drawInput(field)
                        .modifier(FieldBox(failed: !failure.isEmpty))
                    if !failure.isEmpty {
                        Text(failure)
                            .font(Tokens.Typography.caption)
                            .foregroundStyle(.statusFailure)
                    } else if !field.detail.isEmpty {
                        Text(field.detail)
                            .font(Tokens.Typography.caption)
                            .foregroundStyle(.textSecondary)
                    }
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .disabled(disabled)
    }

    @ViewBuilder
    private func drawInput(_ field: LinkField) -> some View {
        switch field.type {
        case .phoneNumber:
            // Both fields are vertical and meet at their tops, so their first lines share one baseline: a vertical
            // field sets its line a little higher than a single-line one, and an empty one reports no true baseline.
            HStack(alignment: .top, spacing: Tokens.Layout.item) {
                // As wide as the code it holds, or the default code it prompts with: a vertical field fixed to its
                // ideal size has no width.
                Text(readShownDialCode(field))
                    .hidden()
                    .overlay(alignment: .topLeading) {
                        TextField(
                            LinkingWords.countryCode, text: bindDialCode(field),
                            prompt: Text(LinkingWords.defaultDialCode), axis: .vertical
                        )
                        .keyboardType(.phonePad)
                        .accessibilityLabel(LinkingWords.countryCode)
                    }
                // Vertical, so a number too long for the row at a large text size wraps rather than being cut; the
                // phone pad has no return key to break a line.
                TextField(field.name, text: bindTyped(field), axis: .vertical)
                    .keyboardType(.phonePad)
                    .textContentType(.telephoneNumber)
            }
        case .password:
            SecureField(field.name, text: bindTyped(field))
                .textContentType(.password)
        case .select:
            Picker(field.name, selection: bindTyped(field)) {
                ForEach(field.options, id: \.value) { option in
                    Text(option.value).tag(option.value)
                }
            }
            .pickerStyle(.menu)
        case .username, .email, .code, .text:
            TextField(field.name, text: bindTyped(field))
                .keyboardType(field.type == .email ? .emailAddress : .default)
                .textContentType(readContentType(field.type))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        }
    }

    private func readContentType(_ type: LinkFieldType) -> UITextContentType? {
        switch type {
        case .username: .username
        case .email: .emailAddress
        case .code: .oneTimeCode
        case .phoneNumber, .password, .text, .select: nil
        }
    }

    private func bindTyped(_ field: LinkField) -> Binding<String> {
        Binding(get: { model.typed[field.id, default: ""] }, set: { model.typed[field.id] = $0 })
    }

    /// The dial code the field shows: what is typed, or the default code it prompts with.
    private func readShownDialCode(_ field: LinkField) -> String {
        let code = model.readDialCode(of: field)
        return code.isEmpty ? LinkingWords.defaultDialCode : code
    }

    private func bindDialCode(_ field: LinkField) -> Binding<String> {
        Binding(get: { model.readDialCode(of: field) }, set: { model.dialCodes[field.id] = $0 })
    }
}

/// A field's box: the body's type on the raised surface, at the field's corner, outlined in the failure colour while
/// the step's last submission stands refused.
private struct FieldBox: ViewModifier {
    let failed: Bool

    func body(content: Content) -> some View {
        content
            .font(Tokens.Typography.body)
            .foregroundStyle(.textPrimary)
            .padding(Tokens.Space.x3)
            .frame(minHeight: Tokens.Size.hit)
            .background(.surfaceScreenRaised, in: .rect(cornerRadius: Tokens.Radius.field))
            .overlay {
                if failed {
                    RoundedRectangle(cornerRadius: Tokens.Radius.field).strokeBorder(.statusFailure)
                }
            }
    }
}
