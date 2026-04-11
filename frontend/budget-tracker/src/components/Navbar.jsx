import { NavLink } from 'react-router-dom'
import { classNames } from '../utils/receiptHelpers'

const NAV_ITEMS = [
    { to: '/home', label: 'Home' },
    { to: '/receipts', label: 'Receipts' },
    { to: '/dashboard', label: 'Dashboard' },
]

function Navbar() {
    return (
        <nav className="animate-enter mt-6 rounded-[1.4rem] border border-line/90 bg-paper/85 p-2 shadow-card backdrop-blur-sm">
            <div className="grid grid-cols-3 gap-2">
                {NAV_ITEMS.map((item) => (
                    <NavLink
                        key={item.to}
                        to={item.to}
                        className={({ isActive }) =>
                            classNames(
                                'rounded-xl px-3 py-2.5 text-center text-sm font-semibold tracking-wide transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight/50',
                                isActive
                                    ? 'bg-primary text-[#fff8ee] shadow-lift'
                                    : 'bg-transparent text-muted hover:bg-surface hover:text-ink',
                            )
                        }
                    >
                        {item.label}
                    </NavLink>
                ))}
            </div>
        </nav>
    )
}

export default Navbar
