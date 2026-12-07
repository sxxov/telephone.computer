package computer.telephone.design.system

import com.airbnb.lottie.LottieComposition // want "^LottieImport: com.airbnb.lottie.LottieComposition is Lottie"
import com.airbnb.lottie.compose.* // want "^LottieImport: com.airbnb.lottie.compose is Lottie"
import com.airbnb.lottie.LottieDrawable as Drawable // want "^LottieImport: com.airbnb.lottie.LottieDrawable is Lottie"
import com.airbnb.lottiefiles.Library

// A sticker cell draws through StickerAnimation; a package that only begins with the same letters is not Lottie's.
