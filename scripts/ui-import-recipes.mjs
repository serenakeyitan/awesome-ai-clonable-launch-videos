export const PATTERNS = Object.freeze([
  'onboarding', 'home', 'feed', 'list', 'detail', 'form', 'checkout', 'paywall',
  'chat', 'profile', 'settings', 'search', 'empty-state', 'chart',
]);

export const recipes = [
  {
    id: 'notes',
    brand: 'Apple',
    name: 'Notes',
    platform: 'ios',
    category: 'Productivity',
    stage: 'build',
    open: 'notes',
    screens: [
      {
        id: 'notebook', title: 'All iCloud notes', pattern: 'list', tags: ['notes'],
        steps: [{ waitFor: '#app .notes-large-title' }],
        mask: ['#note-list .row-copy strong', '#note-list .row-copy small:first-of-type'],
        keepImages: [],
      },
      {
        id: 'editor', title: 'Blank note editor', pattern: 'form', tags: ['notes'],
        steps: [
          { tap: '#app .native-search-toolbar [data-act="note-new"]' },
          { waitFor: '#app #note-editor' },
        ],
        mask: ['#note-editor'], keepImages: [],
      },
    ],
    flows: [{ id: 'compose-note', title: 'Open a new note', screenIds: ['notebook', 'editor'] }],
  },
  {
    id: 'settings',
    brand: 'Apple',
    name: 'Settings',
    platform: 'ios',
    category: 'Utilities',
    stage: 'build',
    open: 'settings',
    screens: [
      {
        id: 'home', title: 'Device settings', pattern: 'settings', tags: ['device'],
        steps: [{ waitFor: '#app [data-act="settings-device"][data-value="wifi"]' }],
        mask: ['.settings-account-card .row-copy', '.settings-account-card .avatar',
          '[data-act="settings-lives"]'], keepImages: [],
      },
      {
        id: 'display', title: 'Display and brightness', pattern: 'settings', tags: ['device'],
        steps: [
          { tap: '#app [data-act="settings-device"][data-value="display"]' },
          { waitFor: '#app #settings-brightness' },
        ],
        mask: [], keepImages: [],
      },
    ],
    flows: [{ id: 'display-settings', title: 'Find display settings', screenIds: ['home', 'display'] }],
  },
  {
    id: 'calendar',
    brand: 'Apple',
    name: 'Calendar',
    platform: 'ios',
    category: 'Productivity',
    stage: 'build',
    open: 'calendar',
    screens: [
      {
        id: 'month', title: 'Month view', pattern: 'home', tags: ['calendar'],
        steps: [{ waitFor: '#app .calendar-grid' }],
        mask: ['.calendar-event-pill', '#calendar-events [data-act="calendar-view-event"]'],
        keepImages: [],
      },
      {
        id: 'new-event', title: 'New event form', pattern: 'form', tags: ['calendar'],
        steps: [{ tap: '#app [data-act="calendar-add"]' }, { waitFor: '#app #event-form' }],
        mask: ['.calendar-event-pill', '#calendar-events [data-act="calendar-view-event"]'],
        keepImages: [],
      },
    ],
    flows: [{ id: 'add-event', title: 'Open the event form', screenIds: ['month', 'new-event'] }],
  },
  {
    id: 'venmo',
    brand: 'Venmo',
    name: 'Venmo',
    platform: 'ios',
    category: 'Finance',
    stage: 'build',
    open: 'venmo',
    screens: [
      {
        id: 'home', title: 'Home with empty activity', pattern: 'empty-state', tags: ['payments'],
        steps: [{ waitFor: '#app .venmo-feed .empty' }],
        mask: ['.feed-item'], keepImages: ['.venmo-tabs img[src="./assets/venmo.webp"]'],
      },
      {
        id: 'pay', title: 'Pay or request form', pattern: 'form', tags: ['payments'],
        steps: [
          { tap: '#app [data-act="v-compose"]' },
          { tap: '#app #v-people [data-act="v-person"][data-value="0"]' },
          { waitFor: '#app #venmo-form' },
        ],
        mask: ['#venmo-form h2', '#venmo-form .avatar', '#v-note'],
        keepImages: [],
      },
      {
        id: 'me', title: 'Me wallet tab', pattern: 'profile', tags: ['wallet'],
        steps: [
          { tap: '#app .venmo-tabs [data-act="tab"][data-value="me"]' },
          { waitFor: '#app .venmo-native-balance' },
        ],
        mask: ['.venmo-me-hero .avatar'], keepImages: ['.venmo-tabs img[src="./assets/venmo.webp"]'],
      },
    ],
    flows: [
      { id: 'open-payment', title: 'Open the payment form', screenIds: ['home', 'pay'] },
      { id: 'open-wallet', title: 'Open the wallet', screenIds: ['home', 'me'] },
    ],
  },
  {
    id: 'robinhood',
    brand: 'Robinhood',
    name: 'Robinhood',
    platform: 'ios',
    category: 'Finance',
    stage: 'build',
    open: 'robinhood',
    screens: [
      {
        id: 'portfolio', title: 'Investing portfolio', pattern: 'chart', tags: ['investing'],
        steps: [{ waitFor: '#app .rh-portfolio' }],
        mask: [], keepImages: ['canvas#portfolio-graph[aria-label="Value of current positions"]'],
      },
      {
        id: 'market-prices', title: 'Market prices list', pattern: 'list', tags: ['investing'],
        steps: [
          { tap: '#app .rh-tabs [data-act="tab"][data-value="account"]' },
          { tap: '#app [data-act="rh-market-prices"]' },
          { waitFor: '#app #rh-quote-time' },
        ],
        mask: [], keepImages: [],
      },
      {
        id: 'order-review', title: 'Market buy order review', pattern: 'checkout', tags: ['investing'],
        steps: [
          { tap: '#app .rh-tabs [data-act="tab"][data-value="account"]' },
          { tap: '#app [data-act="rh-market-prices"]' },
          { tap: '#app [data-act="rh-stock"][data-value="AAPL"]' },
          { tap: '#app [data-act="rh-side"][data-value="Buy"]' },
          { tap: '#app #rh-order button.review-order' },
          { waitFor: '#app .rh-review-swipe' },
        ],
        mask: [], keepImages: [],
      },
    ],
    flows: [{
      id: 'review-order', title: 'Browse prices and review a sample order',
      screenIds: ['portfolio', 'market-prices', 'order-review'],
    }],
  },
];
