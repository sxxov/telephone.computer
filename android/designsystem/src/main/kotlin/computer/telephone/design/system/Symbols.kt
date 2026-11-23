package computer.telephone.design.system

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp

// Symbols are the icons the app draws: Material Symbols, Rounded at weight 400, from Google's material-design-icons
// repository (Apache 2.0), as the iOS app draws SF Symbols. The system has no catalogue of them, so each is its path,
// made into a vector once, at the standalone icon's size; Icon tints it with the content colour. A symbol is added
// here when a component or screen first needs it.
object Symbols {
    // Attach, and add a Space.
    val add: ImageVector by lazy {
        makeSymbol(
            "add",
            Grid.Symbols,
            "M440-440H240q-17 0-28.5-11.5T200-480q0-17 11.5-28.5T240-520h200v-200q0-17 11.5-28.5T480-" +
                "760q17 0 28.5 11.5T520-720v200h200q17 0 28.5 11.5T760-480q0 17-11.5 28.5T720-440H520v200" +
                "q0 17-11.5 28.5T480-200q-17 0-28.5-11.5T440-240v-200Z",
        )
    }

    // A new chat.
    val addComment: ImageVector by lazy {
        makeSymbol(
            "addComment",
            Grid.Symbols,
            "M440-520v80q0 17 11.5 28.5T480-400q17 0 28.5-11.5T520-440v-80h80q17 0 28.5-11.5T640-560q" +
                "0-17-11.5-28.5T600-600h-80v-80q0-17-11.5-28.5T480-720q-17 0-28.5 11.5T440-680v80h-80q-17" +
                " 0-28.5 11.5T320-560q0 17 11.5 28.5T360-520h80ZM240-240l-92 92q-19 19-43.5 8.5T80-177v-6" +
                "23q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v480q0 33-23.5 56.5T800-240H240Zm-34" +
                "-80h594v-480H160v525l46-45Zm-46 0v-480 480Z",
        )
    }

    // Archive.
    val archive: ImageVector by lazy {
        makeSymbol(
            "archive",
            Grid.Symbols,
            "M480-560q-17 0-28.5 11.5T440-520v128l-36-36q-11-11-28-11t-28 11q-11 11-11 28t11 28l104 1" +
                "04q12 12 28 12t28-12l104-104q11-11 11-28t-11-28q-11-11-28-11t-28 11l-36 36v-128q0-17-11." +
                "5-28.5T480-560Zm-280-80v440h560v-440H200Zm0 520q-33 0-56.5-23.5T120-200v-499q0-14 4.5-27" +
                "t13.5-24l50-61q11-14 27.5-21.5T250-840h460q18 0 34.5 7.5T772-811l50 61q9 11 13.5 24t4.5 " +
                "27v499q0 33-23.5 56.5T760-120H200Zm16-600h528l-34-40H250l-34 40Zm264 300Z",
        )
    }

    // Send.
    val arrowUpward: ImageVector by lazy {
        makeSymbol(
            "arrowUpward",
            Grid.Symbols,
            "M440-647 244-451q-12 12-28 11.5T188-452q-11-12-11.5-28t11.5-28l264-264q6-6 13-8.5t15-2.5" +
                "q8 0 15 2.5t13 8.5l264 264q11 11 11 27.5T772-452q-12 12-28.5 12T715-452L520-647v447q0 17" +
                "-11.5 28.5T480-160q-17 0-28.5-11.5T440-200v-447Z",
        )
    }

    // Memories and suggestions.
    val autoAwesome: ImageVector by lazy {
        makeSymbol(
            "autoAwesome",
            Grid.Icons,
            "M19 8.3q-.125 0-.262-.075Q18.6 8.15 18.55 8l-.8-1.75-1.75-.8q-.15-.05-.225-.188Q15.7 5.1" +
                "25 15.7 5t.075-.263Q15.85 4.6 16 4.55l1.75-.8.8-1.75q.05-.15.188-.225.137-.075.262-.075t" +
                ".263.075q.137.075.187.225l.8 1.75 1.75.8q.15.05.225.187.075.138.075.263t-.075.262Q22.15 " +
                "5.4 22 5.45l-1.75.8-.8 1.75q-.05.15-.187.225-.138.075-.263.075Zm0 14q-.125 0-.262-.075-." +
                "138-.075-.188-.225l-.8-1.75-1.75-.8q-.15-.05-.225-.188-.075-.137-.075-.262t.075-.262q.07" +
                "5-.138.225-.188l1.75-.8.8-1.75q.05-.15.188-.225.137-.075.262-.075t.263.075q.137.075.187." +
                "225l.8 1.75 1.75.8q.15.05.225.188.075.137.075.262t-.075.262q-.075.138-.225.188l-1.75.8-." +
                "8 1.75q-.05.15-.187.225-.138.075-.263.075ZM9 18.575q-.275 0-.525-.15T8.1 18l-1.6-3.5L3 1" +
                "2.9q-.275-.125-.425-.375-.15-.25-.15-.525t.15-.525q.15-.25.425-.375l3.5-1.6L8.1 6q.125-." +
                "275.375-.425.25-.15.525-.15t.525.15q.25.15.375.425l1.6 3.5 3.5 1.6q.275.125.425.375.15.2" +
                "5.15.525t-.15.525q-.15.25-.425.375l-3.5 1.6L9.9 18q-.125.275-.375.425-.25.15-.525.15Z",
        )
    }

    // A deleted message.
    val block: ImageVector by lazy {
        makeSymbol(
            "block",
            Grid.Symbols,
            "M480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85" +
                ".5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127" +
                " 85.5T480-80Zm0-80q54 0 104-17.5t92-50.5L228-676q-33 42-50.5 92T160-480q0 134 93 227t227" +
                " 93Zm252-124q33-42 50.5-92T800-480q0-134-93-227t-227-93q-54 0-104 17.5T284-732l448 448Z",
        )
    }

    // Chats.
    val chat: ImageVector by lazy {
        makeSymbol(
            "chat",
            Grid.Symbols,
            "m240-240-92 92q-19 19-43.5 8.5T80-177v-623q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880" +
                "-800v480q0 33-23.5 56.5T800-240H240Zm-34-80h594v-480H160v525l46-45Zm-46 0v-480 480Zm120-" +
                "80h240q17 0 28.5-11.5T560-440q0-17-11.5-28.5T520-480H280q-17 0-28.5 11.5T240-440q0 17 11" +
                ".5 28.5T280-400Zm0-120h400q17 0 28.5-11.5T720-560q0-17-11.5-28.5T680-600H280q-17 0-28.5 " +
                "11.5T240-560q0 17 11.5 28.5T280-520Zm0-120h400q17 0 28.5-11.5T720-680q0-17-11.5-28.5T680" +
                "-720H280q-17 0-28.5 11.5T240-680q0 17 11.5 28.5T280-640Z",
        )
    }

    // Close.
    val close: ImageVector by lazy {
        makeSymbol(
            "close",
            Grid.Symbols,
            "M480-424 284-228q-11 11-28 11t-28-11q-11-11-11-28t11-28l196-196-196-196q-11-11-11-28t11-" +
                "28q11-11 28-11t28 11l196 196 196-196q11-11 28-11t28 11q11 11 11 28t-11 28L536-480l196 19" +
                "6q11 11 11 28t-11 28q-11 11-28 11t-28-11L480-424Z",
        )
    }

    // Delete.
    val delete: ImageVector by lazy {
        makeSymbol(
            "delete",
            Grid.Symbols,
            "M280-120q-33 0-56.5-23.5T200-200v-520q-17 0-28.5-11.5T160-760q0-17 11.5-28.5T200-800h160" +
                "q0-17 11.5-28.5T400-840h160q17 0 28.5 11.5T600-800h160q17 0 28.5 11.5T800-760q0 17-11.5 " +
                "28.5T760-720v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM400-280q17 0 28.5" +
                "-11.5T440-320v-280q0-17-11.5-28.5T400-640q-17 0-28.5 11.5T360-600v280q0 17 11.5 28.5T400" +
                "-280Zm160 0q17 0 28.5-11.5T600-320v-280q0-17-11.5-28.5T560-640q-17 0-28.5 11.5T520-600v2" +
                "80q0 17 11.5 28.5T560-280ZM280-720v520-520Z",
        )
    }

    // A document.
    val description: ImageVector by lazy {
        makeSymbol(
            "description",
            Grid.Symbols,
            "M360-240h240q17 0 28.5-11.5T640-280q0-17-11.5-28.5T600-320H360q-17 0-28.5 11.5T320-280q0" +
                " 17 11.5 28.5T360-240Zm0-160h240q17 0 28.5-11.5T640-440q0-17-11.5-28.5T600-480H360q-17 0" +
                "-28.5 11.5T320-440q0 17 11.5 28.5T360-400ZM240-80q-33 0-56.5-23.5T160-160v-640q0-33 23.5" +
                "-56.5T240-880h287q16 0 30.5 6t25.5 17l194 194q11 11 17 25.5t6 30.5v447q0 33-23.5 56.5T72" +
                "0-80H240Zm280-560q0 17 11.5 28.5T560-600h160L520-800v160Z",
        )
    }

    // A failed send.
    val error: ImageVector by lazy {
        makeSymbol(
            "error",
            Grid.Symbols,
            "M480-280q17 0 28.5-11.5T520-320q0-17-11.5-28.5T480-360q-17 0-28.5 11.5T440-320q0 17 11.5" +
                " 28.5T480-280Zm0-160q17 0 28.5-11.5T520-480v-160q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T" +
                "440-640v160q0 17 11.5 28.5T480-440Zm0 360q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q" +
                "0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-48" +
                "0q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Z",
        )
    }

    // A GIF.
    val gifBox: ImageVector by lazy {
        makeSymbol(
            "gifBox",
            Grid.Symbols,
            "M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v" +
                "560q0 33-23.5 56.5T760-120H200Zm140-280h40q17 0 28.5-11.5T420-440v-20q0-8-6-14t-14-6q-8 " +
                "0-14 6t-6 14v20h-40v-80h60q8 0 14-6t6-14q0-8-6-14t-14-6h-60q-17 0-28.5 11.5T300-520v80q0" +
                " 17 11.5 28.5T340-400Zm140 0q8 0 14-6t6-14v-120q0-8-6-14t-14-6q-8 0-14 6t-6 14v120q0 8 6" +
                " 14t14 6Zm80 0q8 0 14-6t6-14v-40h40q8 0 14-6t6-14q0-8-6-14t-14-6h-40v-20h60q8 0 14-6t6-1" +
                "4q0-8-6-14t-14-6h-80q-8 0-14 6t-6 14v120q0 8 6 14t14 6Z",
        )
    }

    // An audio file.
    val headphones: ImageVector by lazy {
        makeSymbol(
            "headphones",
            Grid.Symbols,
            "M280-120h-80q-33 0-56.5-23.5T120-200v-280q0-75 28.5-140.5t77-114q48.5-48.5 114-77T480-84" +
                "0q75 0 140.5 28.5t114 77q48.5 48.5 77 114T840-480v280q0 33-23.5 56.5T760-120h-80q-33 0-5" +
                "6.5-23.5T600-200v-160q0-33 23.5-56.5T680-440h80v-40q0-117-81.5-198.5T480-760q-117 0-198." +
                "5 81.5T200-480v40h80q33 0 56.5 23.5T360-360v160q0 33-23.5 56.5T280-120Z",
        )
    }

    // A pinned chat.
    val keep: ImageVector by lazy {
        makeSymbol(
            "keep",
            Grid.Symbols,
            "M640-760v280l68 68q6 6 9 13.5t3 15.5v23q0 17-11.5 28.5T680-320H520v223q0 8-3 15.5T508-68" +
                "l-14 14q-6 6-14 6t-14-6l-14-14q-6-6-9-13.5T440-97v-223H280q-17 0-28.5-11.5T240-360v-23q0" +
                "-8 3-15.5t9-13.5l68-68v-280q-17 0-28.5-11.5T280-800q0-17 11.5-28.5T320-840h320q17 0 28.5" +
                " 11.5T680-800q0 17-11.5 28.5T640-760Z",
        )
    }

    // A location.
    val locationOn: ImageVector by lazy {
        makeSymbol(
            "locationOn",
            Grid.Symbols,
            "M480-107q-14 0-28-5t-25-15q-65-60-115-117t-83.5-110.5q-33.5-53.5-51-103T160-552q0-150 96" +
                ".5-239T480-880q127 0 223.5 89T800-552q0 45-17.5 94.5t-51 103Q698-301 648-244T533-127q-11" +
                " 10-25 15t-28 5Zm0-373q33 0 56.5-23.5T560-560q0-33-23.5-56.5T480-640q-33 0-56.5 23.5T400" +
                "-560q0 33 23.5 56.5T480-480Z",
        )
    }

    // Privacy.
    val lock: ImageVector by lazy {
        makeSymbol(
            "lock",
            Grid.Symbols,
            "M240-80q-33 0-56.5-23.5T160-160v-400q0-33 23.5-56.5T240-640h40v-80q0-83 58.5-141.5T480-9" +
                "20q83 0 141.5 58.5T680-720v80h40q33 0 56.5 23.5T800-560v400q0 33-23.5 56.5T720-80H240Zm0" +
                "-80h480v-400H240v400Zm240-120q33 0 56.5-23.5T560-360q0-33-23.5-56.5T480-440q-33 0-56.5 2" +
                "3.5T400-360q0 33 23.5 56.5T480-280ZM360-640h240v-80q0-50-35-85t-85-35q-50 0-85 35t-35 85" +
                "v80ZM240-160v-400 400Z",
        )
    }

    // A voice note.
    val mic: ImageVector by lazy {
        makeSymbol(
            "mic",
            Grid.Symbols,
            "M480-400q-50 0-85-35t-35-85v-240q0-50 35-85t85-35q50 0 85 35t35 85v240q0 50-35 85t-85 35" +
                "Zm-40 240v-83q-92-13-157.5-78T203-479q-2-17 9-29t28-12q17 0 28.5 11.5T284-480q14 70 69.5" +
                " 115T480-320q72 0 127-45.5T676-480q4-17 15.5-28.5T720-520q17 0 28 12t9 29q-14 91-79 157t" +
                "-158 79v83q0 17-11.5 28.5T480-120q-17 0-28.5-11.5T440-160Z",
        )
    }

    // A muted chat.
    val notificationsOff: ImageVector by lazy {
        makeSymbol(
            "notificationsOff",
            Grid.Symbols,
            "M646-200H200q-17 0-28.5-11.5T160-240q0-17 11.5-28.5T200-280h40v-280q0-33 8.5-65t25.5-61l" +
                "126 126H288L84-764q-11-11-11-28t11-28q11-11 28-11t28 11l680 680q11 11 11.5 27.5T820-84q-" +
                "11 11-28 11t-28-11L646-200Zm74-251q0 12-7 22t-18 15q-11 5-23 2.5T652-422L367-707q-7-7-10" +
                "-15t-3-17q0-11 5.5-21.5T375-776q11-5 22-9t23-7v-28q0-25 17.5-42.5T480-880q25 0 42.5 17.5" +
                "T540-820v28q80 20 130 85t50 147v109ZM480-80q-30 0-53.5-16.5T403-141q0-8 6.5-13.5T424-160" +
                "h112q8 0 14.5 5.5T557-141q0 28-23.5 44.5T480-80Z",
        )
    }

    // Paused.
    val pauseCircle: ImageVector by lazy {
        makeSymbol(
            "pauseCircle",
            Grid.Symbols,
            "M400-320q17 0 28.5-11.5T440-360v-240q0-17-11.5-28.5T400-640q-17 0-28.5 11.5T360-600v240q" +
                "0 17 11.5 28.5T400-320Zm160 0q17 0 28.5-11.5T600-360v-240q0-17-11.5-28.5T560-640q-17 0-2" +
                "8.5 11.5T520-600v240q0 17 11.5 28.5T560-320ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-1" +
                "27T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 " +
                "127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134" +
                "-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z",
        )
    }

    // A person with no initials.
    val person: ImageVector by lazy {
        makeSymbol(
            "person",
            Grid.Symbols,
            "M480-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47Z " +
                "M160-240v-32q0-34 17.5-62.5T224-378q62-31 126-46.5T480-440q66 0 130 15.5T736-378q29 15 4" +
                "6.5 43.5T800-272v32q0 33-23.5 56.5T720-160H240q-33 0-56.5-23.5T160-240Z",
        )
    }

    // A photo.
    val photoCamera: ImageVector by lazy {
        makeSymbol(
            "photoCamera",
            Grid.Symbols,
            "M480-260q75 0 127.5-52.5T660-440q0-75-52.5-127.5T480-620q-75 0-127.5 52.5T300-440q0 75 5" +
                "2.5 127.5T480-260Zm0-80q-42 0-71-29t-29-71q0-42 29-71t71-29q42 0 71 29t29 71q0 42-29 71t" +
                "-71 29ZM160-120q-33 0-56.5-23.5T80-200v-480q0-33 23.5-56.5T160-760h126l50-54q11-12 26.5-" +
                "19t32.5-7h170q17 0 32.5 7t26.5 19l50 54h126q33 0 56.5 23.5T880-680v480q0 33-23.5 56.5T80" +
                "0-120H160Z",
        )
    }

    // A message on its way.
    val schedule: ImageVector by lazy {
        makeSymbol(
            "schedule",
            Grid.Symbols,
            "M520-496v-144q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640v159q0 8 3 15.5t9 13.5l132 1" +
                "32q11 11 28 11t28-11q11-11 11-28t-11-28L520-496ZM480-80q-83 0-156-31.5T197-197q-54-54-85" +
                ".5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 8" +
                "5.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-400Zm0 320q133 0 226.5-9" +
                "3.5T800-480q0-133-93.5-226.5T480-800q-133 0-226.5 93.5T160-480q0 133 93.5 226.5T480-160Z",
        )
    }

    // Search.
    val search: ImageVector by lazy {
        makeSymbol(
            "search",
            Grid.Symbols,
            "M380-320q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 4" +
                "4-14 83t-38 69l224 224q11 11 11 28t-11 28q-11 11-28 11t-28-11L532-372q-30 24-69 38t-83 1" +
                "4Zm0-80q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52" +
                ".5 127.5T380-400Z",
        )
    }

    // A Space with no initial.
    val stacks: ImageVector by lazy {
        makeSymbol(
            "stacks",
            Grid.Symbols,
            "M480-411q-10 0-19.5-2.5T442-421L104-605q-11-6-15.5-15T84-640q0-11 4.5-20t15.5-15l338-184" +
                "q9-5 18.5-7.5T480-869q10 0 19.5 2.5T518-859l338 184q11 6 15.5 15t4.5 20q0 11-4.5 20T856-" +
                "605L518-421q-9 5-18.5 7.5T480-411Zm0 80 314-171q2-1 19-5 17 0 28.5 11.5T853-467q0 11-5 2" +
                "0t-16 15L518-261q-9 5-18.5 7.5T480-251q-10 0-19.5-2.5T442-261L128-432q-11-6-16-15t-5-20q" +
                "0-17 11.5-28.5T147-507q5 0 9.5 1.5t9.5 3.5l314 171Zm0 160 314-171q2-1 19-5 17 0 28.5 11." +
                "5T853-307q0 11-5 20t-16 15L518-101q-9 5-18.5 7.5T480-91q-10 0-19.5-2.5T442-101L128-272q-" +
                "11-6-16-15t-5-20q0-17 11.5-28.5T147-347q5 0 9.5 1.5t9.5 3.5l314 171Z",
        )
    }

    // A sticker.
    val sticker: ImageVector by lazy {
        makeSymbol(
            "sticker",
            Grid.Symbols,
            "M460-360q64 0 113.5-39.5T637-500q2-6-3-10.5t-11-2.5l-282 79q-8 2-9.5 9.5T335-412q25 24 5" +
                "7 38t68 14ZM294-510l106-30q4-28-14-49t-46-21q-25 0-42.5 17.5T280-550q0 11 4 21t10 19Zm24" +
                "0-70 106-30q5-28-13.5-49T580-680q-25 0-42.5 17.5T520-620q0 11 4 21t10 19ZM200-120q-33 0-" +
                "56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v407q0 16-6 30.5" +
                "T817-297L663-143q-11 11-25.5 17t-30.5 6H200Zm400-80 160-160h-80q-33 0-56.5 23.5T600-280v" +
                "80Z",
        )
    }

    // A video.
    val videocam: ImageVector by lazy {
        makeSymbol(
            "videocam",
            Grid.Symbols,
            "M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h480q33 0 56.5 23.5T720-720v1" +
                "80l126-126q10-10 22-5t12 19v344q0 14-12 19t-22-5L720-420v180q0 33-23.5 56.5T640-160H160Z",
        )
    }

    // A warning.
    val warning: ImageVector by lazy {
        makeSymbol(
            "warning",
            Grid.Symbols,
            "M109-120q-11 0-20-5.5T75-140q-5-9-5.5-19.5T75-180l370-640q6-10 15.5-15t19.5-5q10 0 19.5 " +
                "5t15.5 15l370 640q6 10 5.5 20.5T885-140q-5 9-14 14.5t-20 5.5H109Zm69-80h604L480-720 178-" +
                "200Zm302-40q17 0 28.5-11.5T520-280q0-17-11.5-28.5T480-320q-17 0-28.5 11.5T440-280q0 17 1" +
                "1.5 28.5T480-240Zm0-120q17 0 28.5-11.5T520-400v-120q0-17-11.5-28.5T480-560q-17 0-28.5 11" +
                ".5T440-520v120q0 17 11.5 28.5T480-360Zm0-100Z",
        )
    }

    // Offline.
    val wifiOff: ImageVector by lazy {
        makeSymbol(
            "wifiOff",
            Grid.Symbols,
            "M762-84 414-434q-31 7-59.5 19T301-386q-21 14-46.5 14.5T212-389q-18-18-16.5-43.5T217-473q" +
                "23-17 48.5-31t52.5-26l-90-90q-26 14-50.5 29.5T130-557q-20 16-45.5 16T42-559q-18-18-17-43" +
                "t21-41q22-18 45-34.5t49-30.5l-56-56q-11-11-11-28t11-28q11-11 28-11t28 11l679 679q12 12 1" +
                "2 28.5T819-84q-12 11-28.5 11.5T762-84Zm-282-36q-42 0-71-29.5T380-220q0-42 29-71t71-29q42" +
                " 0 71 29t29 71q0 41-29 70.5T480-120Zm273-275q-16 16-37.5 15.5T678-396l-10-10-10-10-96-96" +
                "q-13-13-5-27t28-9q45 11 85.5 31t75.5 47q18 14 20.5 36.5T753-395Zm165-164q-17 18-42 18.5T" +
                "831-556q-72-59-161.5-91.5T480-680q-21 0-40.5 1.5T400-674q-25 4-45-10.5T331-724q-4-25 11-" +
                "45t40-24q24-4 48.5-5.5T480-800q125 0 235.5 41.5T914-644q20 17 21 42t-17 43Z",
        )
    }
}

// The standalone icon's size (R-11), every icon button's glyph and the bar's: Size.iconStandalone, grown with the text
// as iOS's glyph is, up to where the largest steps start, so it stays inside the button's touch target.
@Composable
@ReadOnlyComposable
internal fun standaloneIcon(): Dp =
    Tokens.Size.iconStandalone * LocalDensity.current.fontScale.coerceAtMost(LARGEST_STEPS_FONT_SCALE)

// The grid a symbol's path is drawn on: the Material Symbols' 960 units, whose y runs up from the baseline, or the
// older 24 units of a symbol the repository has only in that form.
internal enum class Grid(
    val units: Float,
    val shift: Float,
) {
    Symbols(units = 960f, shift = 960f),
    Icons(units = 24f, shift = 0f),
}

private fun makeSymbol(
    name: String,
    grid: Grid,
    path: String,
): ImageVector =
    ImageVector
        .Builder(
            name = name,
            defaultWidth = Tokens.Size.iconStandalone,
            defaultHeight = Tokens.Size.iconStandalone,
            viewportWidth = grid.units,
            viewportHeight = grid.units,
        ).addGroup(translationY = grid.shift)
        .addPath(addPathNodes(path), fill = SolidColor(Color.Black))
        .build()
