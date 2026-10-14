package computer.telephone.connectors.push

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import computer.telephone.connectors.StoredSession
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * Points this phone's relay registrations at a new FCM token (plan064 M4b),
 * so pushes keep arriving when FCM rotates the token while the app is not
 * running. It reads each registration the app keeps in the keychain
 * (src/features/push/registration.ts) and rotates it with its manage token,
 * which never leaves the device. The app checks again at its next start and
 * registers anew when the relay revoked a registration.
 */
class PushTokenWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    companion object {
        private val NETWORKS = listOf("whatsapp", "facebook_messenger", "instagram")
        // A relay that keeps failing is tried again at the app's next start.
        private const val MAX_ATTEMPTS = 5
        // One request to the relay; it answers from its registration store.
        private const val REQUEST_TIMEOUT_MS = 10_000

        fun enqueue(context: Context) {
            val request = OneTimeWorkRequest.Builder(PushTokenWorker::class.java)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("push-token", ExistingWorkPolicy.REPLACE, request)
        }
    }

    private enum class Outcome { ROTATED, GONE, RETRY }

    override fun doWork(): Result {
        val token = PushState.readToken(applicationContext) ?: return Result.success()
        var retry = false
        for (network in NETWORKS) {
            val stored = StoredSession.readItem(applicationContext, "telephone-computer_push_$network") ?: continue
            val registration = JSONObject(stored)
            if (registration.optString("token") == token) continue
            val outcome = rotate(registration, token)
            Log.i(PushWork.TAG, "push.token_rotated network=$network outcome=${outcome.name.lowercase()}")
            retry = retry || outcome == Outcome.RETRY
        }
        return if (retry && runAttemptCount + 1 < MAX_ATTEMPTS) Result.retry() else Result.success()
    }

    /** `PUT /v2/registrations/{id}` on the relay that issued the registration. */
    private fun rotate(registration: JSONObject, token: String): Outcome {
        val id = URLEncoder.encode(registration.getString("registrationId"), "UTF-8")
        val body = JSONObject()
            .put("destination", JSONObject().put("platform", "fcm").put("token", token))
            .toString().toByteArray(StandardCharsets.UTF_8)
        val connection = URL("${registration.getString("relayOrigin")}/v2/registrations/$id").openConnection() as HttpURLConnection
        return try {
            connection.requestMethod = "PUT"
            connection.connectTimeout = REQUEST_TIMEOUT_MS
            connection.readTimeout = REQUEST_TIMEOUT_MS
            connection.doOutput = true
            connection.setRequestProperty("authorization", "Bearer ${registration.getString("manageToken")}")
            connection.setRequestProperty("content-type", "application/json")
            connection.outputStream.use { it.write(body) }
            when (connection.responseCode) {
                HttpURLConnection.HTTP_OK -> Outcome.ROTATED
                // Revoked (410) or not this registration's token (401): the app registers again.
                HttpURLConnection.HTTP_GONE, HttpURLConnection.HTTP_UNAUTHORIZED -> Outcome.GONE
                else -> Outcome.RETRY
            }
        } catch (unreachable: IOException) {
            Outcome.RETRY
        } finally {
            connection.disconnect()
        }
    }
}
