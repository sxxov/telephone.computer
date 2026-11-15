# Each throwable's no-arg constructor, which StrippingHandler makes an uncaught throwable's copy of its own class by, so
# a release build's crash report names the class R8 would otherwise leave without one.
-keepclassmembers class * extends java.lang.Throwable {
    <init>();
}
