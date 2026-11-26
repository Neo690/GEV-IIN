# Keep mipmap launcher icons for all densities - released by Codebuff
-keep class com.outil.memoire.R$mipmap {
    *;
}

# Keep the mipmap drawable resources
-keep com.outil.memoire.R$mipmap

# Keep ic_launcher and ic_launcher_round for all densities
-keepclassmembers class * {
    * get *.* ic_launcher*;
    * get *.* ic_launcher_round*;
}

# Keep all mipmap resources from optimization
-keepclassfication,members,inverseclass class android.graphics.drawable.BitmapDrawable;

# Explicitly keep mipmap assets
-keep,allowobfuscation class com.outil.memoire.mipmap.*

# Prevent shrinking of density-specific resources
-keep class com.outil.memoire.BuildConfig {
    *;
}

# Keep resource IDs for mipmap
-keepintables class com.outil.memoire.R$mipmap

# Additional: keep all res/mipmap resources
-keep class com.outil.memoire.R$drawable {
    *;
}

-keep com.outil.memoire.R$drawable