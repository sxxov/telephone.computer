package computer.telephone.feature.other // want "^FeaturePackage: computer.telephone.feature.other is not in computer.telephone.feature.sample$"

import android.os.Build
import android.os.Bundle
import computer.telephone.core.api.Core // want "^FeatureImport: computer.telephone.core.api.Core is the bound core's"
import computer.telephone.core.binding.GoCoreTransport // want "^FeatureImport: computer.telephone.core.binding.GoCoreTransport is the bound core's"
import computer.telephone.core.client.CoreAPI
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.feature.chats.ChatsScreen // want "^FeatureImport: computer.telephone.feature.chats.ChatsScreen is another feature's"
import computer.telephone.feature.sample.detail.Detail
