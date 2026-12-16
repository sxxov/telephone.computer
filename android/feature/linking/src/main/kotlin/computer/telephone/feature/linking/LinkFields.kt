package computer.telephone.feature.linking

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import computer.telephone.core.client.LinkField
import computer.telephone.core.client.LinkFieldType
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens

// LinkFields draws a user-input step's fields, each by its type: the keyboard that suits it, a phone number with its
// dial code at the field's start, a password hidden, and a choice as a menu of its options. Why the last submission
// failed, as the core gives it, sits on the last field as its error. What is typed goes to the model, in memory only.
@Composable
internal fun LinkFields(
    state: LinkFlowState,
    fields: List<LinkField>,
    error: String,
    enabled: Boolean,
    actions: LinkFlowActions,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Tokens.Layout.section)) {
        for (field in fields) {
            // The failure belongs to the step, so it sits on the step's last field, in its supporting text's place.
            val failure = if (field.id == fields.last().id) error else ""
            if (field.type == LinkFieldType.SELECT) {
                SelectField(field, state.typed[field.id].orEmpty(), failure, enabled) { actions.onType(field, it) }
            } else {
                TypedField(state, field, failure, enabled, actions)
            }
        }
    }
}

// What shows under a field: the step's failure when there is one, else the field's own detail.
private fun pickSupporting(
    field: LinkField,
    failure: String,
): (@Composable () -> Unit)? {
    val line = failure.ifEmpty { field.detail }
    return if (line.isEmpty()) null else ({ Text(line) })
}

@Composable
private fun TypedField(
    state: LinkFlowState,
    field: LinkField,
    failure: String,
    enabled: Boolean,
    actions: LinkFlowActions,
) {
    val phone = field.type == LinkFieldType.PHONE_NUMBER
    OutlinedTextField(
        value = state.typed[field.id].orEmpty(),
        onValueChange = { actions.onType(field, it) },
        modifier = Modifier.fillMaxWidth(),
        enabled = enabled,
        label = { Text(field.name) },
        leadingIcon =
            if (phone) ({ DialCode(state.readDialCode(field), enabled) { actions.onDialCode(field, it) } }) else null,
        supportingText = pickSupporting(field, failure),
        isError = failure.isNotEmpty(),
        singleLine = true,
        visualTransformation =
            if (field.type == LinkFieldType.PASSWORD) PasswordVisualTransformation() else VisualTransformation.None,
        // Autocorrect stays off, as on iOS, so the keyboard does not rewrite a typed code, username or password.
        keyboardOptions = KeyboardOptions(keyboardType = field.type.pickKeyboard(), autoCorrectEnabled = false),
    )
}

// The dial code, typed at the phone field's start, as wide as what it holds.
@Composable
private fun DialCode(
    code: String,
    enabled: Boolean,
    onChange: (String) -> Unit,
) {
    val label = stringResource(R.string.linking_country_code)
    BasicTextField(
        value = code,
        onValueChange = onChange,
        modifier =
            Modifier
                .padding(start = Tokens.Space.x3)
                .width(IntrinsicSize.Min)
                .semantics { contentDescription = label },
        enabled = enabled,
        textStyle = LocalTextStyle.current.copy(color = TelephoneTheme.colors.textPrimary),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
        singleLine = true,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SelectField(
    field: LinkField,
    chosen: String,
    failure: String,
    enabled: Boolean,
    onChoose: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it && enabled }) {
        OutlinedTextField(
            value = chosen,
            onValueChange = {},
            modifier =
                Modifier
                    .fillMaxWidth()
                    .menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable, enabled),
            enabled = enabled,
            readOnly = true,
            label = { Text(field.name) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = open) },
            supportingText = pickSupporting(field, failure),
            isError = failure.isNotEmpty(),
        )
        ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (option in field.options) {
                DropdownMenuItem(
                    text = { Text(option.value) },
                    onClick = {
                        onChoose(option.value)
                        open = false
                    },
                )
            }
        }
    }
}

private fun LinkFieldType.pickKeyboard(): KeyboardType =
    when (this) {
        LinkFieldType.PHONE_NUMBER -> KeyboardType.Phone
        LinkFieldType.PASSWORD -> KeyboardType.Password
        LinkFieldType.EMAIL -> KeyboardType.Email
        LinkFieldType.USERNAME, LinkFieldType.CODE, LinkFieldType.TEXT, LinkFieldType.SELECT -> KeyboardType.Ascii
    }
