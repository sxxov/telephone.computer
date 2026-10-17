package computer.telephone.connectors

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewDatabase
import mobile.CookieSource
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The cookie jar of the Instagram and Messenger sign-in window (NU-13, C132), for the Go runtime.
 * The window is react-native-webview's WebView, whose cookies live in the process-wide
 * [CookieManager]; only native code can read it, and only here are the HttpOnly session cookies
 * visible. The cookies go straight to Go (setCookieSource): they never pass through JavaScript, a
 * log or a file. The app's only WebView is this window, so emptying the WebView's stores empties the
 * window and nothing else: the cookies, web storage, the HTTP cache (messenger.com's finish page can
 * leave the thread list in it) and saved form data, as iOS removes every website data type.
 */
class MetaLoginCookies(private val context: Context) : CookieSource {
    private val mainHandler = Handler(Looper.getMainLooper())

    /**
     * Runs [work] on the main thread, where the manager's callbacks need a Looper, and waits for
     * it to call back with its result. Go calls from its own thread; on the main thread waiting
     * would never end, so that is refused.
     */
    private fun <T> onMainThread(work: (done: (T) -> Unit) -> Unit): T {
        check(Looper.myLooper() != Looper.getMainLooper()) { "A cookie call from the main thread would wait on itself" }
        val finished = CountDownLatch(1)
        var result: T? = null
        mainHandler.post {
            work { value ->
                result = value
                finished.countDown()
            }
        }
        check(finished.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) { "The sign-in window did not answer" }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    override fun readCookies(pageURL: String, names: String): String {
        require(pageURL.startsWith("https://")) { "The sign-in page is not an https address" }
        val wanted = names.split(",").filter { it.isNotEmpty() }.toSet()
        // The cookies the browser would send to this address, in the form of the Cookie request
        // header ("a=1; b=2"), so the manager has already applied each cookie's domain and path.
        val header = onMainThread<String> { done -> done(CookieManager.getInstance().getCookie(pageURL) ?: "") }
        val found = JSONObject()
        for (pair in header.split("; ")) {
            val separator = pair.indexOf('=')
            if (separator <= 0) continue
            val name = pair.substring(0, separator)
            if (name in wanted && !found.has(name)) found.put(name, pair.substring(separator + 1))
        }
        return found.toString()
    }

    // Cache and form data are the WebView's, and the cache is per application, so one WebView clears it for the
    // window's; the cookie manager reports last, which ends the call. Form data is a no-op from API 26 (the system
    // autofill keeps it), and clearing it costs nothing before that.
    @Suppress("DEPRECATION")
    override fun clearCookies() {
        val cleared =
            onMainThread<Boolean> { done ->
                WebView(context).apply {
                    clearCache(true)
                    destroy()
                }
                WebViewDatabase.getInstance(context).clearFormData()
                WebStorage.getInstance().deleteAllData()
                val manager = CookieManager.getInstance()
                manager.removeAllCookies { done(true) }
                manager.flush()
            }
        check(cleared) { "The sign-in window could not be emptied" }
    }

    private companion object {
        // How long a call waits for the main thread and the manager.
        const val TIMEOUT_SECONDS = 10L
    }
}
