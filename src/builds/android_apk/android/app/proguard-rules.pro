# Keep StreamVault & youtubedl-android reflection/archive classes intact under R8
-keep class com.streamvault.app.** { *; }
-keep class com.yausername.** { *; }
-keep class org.apache.commons.compress.** { *; }
-dontwarn org.apache.commons.compress.**
