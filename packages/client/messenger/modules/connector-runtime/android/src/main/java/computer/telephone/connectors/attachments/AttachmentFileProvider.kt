package computer.telephone.connectors.attachments

import androidx.core.content.FileProvider

/**
 * The app's own file provider for the copies of attachments handed to the
 * system's viewers (NU-08). It is a class of its own, at an authority of its
 * own (`${applicationId}.attachments` in the manifest), so no library's
 * provider shares its name or its authority: Android registers one provider
 * per authority, and a second provider at the same one breaks whichever
 * library asks for it.
 */
class AttachmentFileProvider : FileProvider()
