package computer.telephone.feature.other // want "^FeaturePackage: computer.telephone.feature.other is not in computer.telephone.feature.sample$"

import android.os.Build // want "^FeatureImport: android.os.Build makes a platform check"
import android.os.Bundle
import computer.telephone.core.api.Core // want "^FeatureImport: computer.telephone.core.api.Core is the bound core's"
import computer.telephone.corebinding.GoCoreTransport // want "^FeatureImport: computer.telephone.corebinding.GoCoreTransport is the bound core's"
import computer.telephone.coreclient.CoreAPI
import computer.telephone.designsystem.TelephoneTheme
import computer.telephone.feature.chats.ChatsScreen // want "^FeatureImport: computer.telephone.feature.chats.ChatsScreen is another feature's"
import computer.telephone.feature.sample.detail.Detail
