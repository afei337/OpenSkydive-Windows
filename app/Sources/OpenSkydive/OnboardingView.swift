// First-run onboarding: three pages under pager dashes on a dark, warm stage. Each page pairs a short
// explanation with a live demo of the product: what OpenSkydive does (OnboardingWelcome), the macOS
// approvals and how to give them (OnboardingPermissions), and the keys that call it (OnboardingShortcuts).
import SwiftUI

struct OnboardingView: View {
    static let pageCount = 3
    var onFinish: () -> Void
    @State private var page: Int
    @StateObject private var status = PermissionStatus()
    @ObservedObject private var settings = AppSettings.shared

    init(startPage: Int = 0, onFinish: @escaping () -> Void) {
        self.onFinish = onFinish
        _page = State(initialValue: min(max(0, startPage), Self.pageCount - 1))
    }

    var body: some View {
        ZStack(alignment: .top) {
            OnboardingBackdrop(page: page)
            Group {
                switch page {
                case 0: WelcomePage(next: next)
                case 1: PermissionsPage(status: status, next: next)
                default: ShortcutsPage(settings: settings, finish: onFinish)
                }
            }
            .id(page)
            .transition(.asymmetric(insertion: .opacity.combined(with: .offset(x: 48)),
                                    removal: .opacity.combined(with: .offset(x: -48))))
            PagerDashes(count: Self.pageCount, page: $page).padding(.top, 18)
        }
        .frame(width: Onb.size.width, height: Onb.size.height)
        .environment(\.colorScheme, .dark)
    }

    private func next() {
        withAnimation(.easeInOut(duration: 0.45)) { page = min(page + 1, Self.pageCount - 1) }
    }
}
