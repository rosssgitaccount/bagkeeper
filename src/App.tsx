import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { CollectionProvider, useCollection } from './db/hooks';
import { getMeta } from './db/db';
import { ToastProvider } from './components/Toast';
import { Layout } from './features/Layout';
import { SearchScreen } from './features/search/SearchScreen';
import { Onboarding } from './features/onboarding/Onboarding';
import { Spinner } from './components/FillBar';

const BrowseScreen = lazy(() => import('./features/browse/BrowseScreen'));
const CardScreen = lazy(() => import('./features/card/CardScreen'));
const ImportScreen = lazy(() => import('./features/import/ImportScreen'));
const ImportHistory = lazy(() => import('./features/import/ImportHistory'));
const ImportBatchScreen = lazy(() => import('./features/import/ImportBatchScreen'));
const QuickAdd = lazy(() => import('./features/import/QuickAdd'));
const StorageScreen = lazy(() => import('./features/storage/StorageScreen'));
const ConsolidateScreen = lazy(() => import('./features/storage/ConsolidateScreen'));
const BagScreen = lazy(() => import('./features/bag/BagScreen'));
const LabelsScreen = lazy(() => import('./features/labels/LabelsScreen'));
const PullListsScreen = lazy(() => import('./features/pull/PullListsScreen'));
const PullListScreen = lazy(() => import('./features/pull/PullListScreen'));
const StatsScreen = lazy(() => import('./features/stats/StatsScreen'));
const SparesScreen = lazy(() => import('./features/stats/SparesScreen'));
const SoldScreen = lazy(() => import('./features/sell/SoldScreen'));
const SettingsScreen = lazy(() => import('./features/settings/SettingsScreen'));
const HistoryScreen = lazy(() => import('./features/settings/HistoryScreen'));
const MoreScreen = lazy(() => import('./features/settings/MoreScreen'));
const BinderScreen = lazy(() => import('./features/binder/BinderScreen'));
const BinderDetailScreen = lazy(() => import('./features/binder/BinderDetailScreen'));
const DecksScreen = lazy(() => import('./features/decks/DecksScreen'));
const CompletionScreen = lazy(() => import('./features/complete/CompletionScreen'));
const WishlistScreen = lazy(() => import('./features/wishlist/WishlistScreen'));
const PreconScreen = lazy(() => import('./features/complete/PreconScreen'));
const SetScreen = lazy(() => import('./features/complete/SetScreen'));
const DeckScreen = lazy(() => import('./features/decks/DeckScreen'));
const PricesScreen = lazy(() => import('./features/prices/PricesScreen'));
const TasksScreen = lazy(() => import('./features/tasks/TasksScreen'));
const ShareScreen = lazy(() => import('./features/share/ShareScreen'));
const SharedView = lazy(() => import('./features/share/SharedView'));
const MyDecksScreen = lazy(() => import('./features/mydecks/MyDecksScreen'));
const DeckDetailScreen = lazy(() => import('./features/mydecks/DeckDetailScreen'));
const CubeDraftScreen = lazy(() => import('./features/mydecks/CubeDraft'));

function Loading() {
  return (
    <div className="flex justify-center py-16">
      <Spinner className="h-6 w-6" />
    </div>
  );
}

function Shell() {
  const { loaded, boxes } = useCollection();
  const location = useLocation();
  // undefined while loading
  const onboarded = useLiveQuery(() => getMeta<boolean>('onboarded', false), []);
  // Share links open on their own, for friends without the app set up.
  if (location.pathname.startsWith('/s/'))
    return (
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/s/:token" element={<SharedView />} />
        </Routes>
      </Suspense>
    );
  if (!loaded || onboarded === undefined) return <Loading />;
  if (!onboarded && boxes.length === 0) return <Onboarding />;
  return (
    <Layout>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<SearchScreen />} />
          <Route path="/browse" element={<BrowseScreen />} />
          <Route path="/card/:id" element={<CardScreen />} />
          <Route path="/import" element={<ImportScreen />} />
          <Route path="/import/history" element={<ImportHistory />} />
          <Route path="/import/batch/:id" element={<ImportBatchScreen />} />
          <Route path="/add" element={<QuickAdd />} />
          <Route path="/storage" element={<StorageScreen />} />
          <Route path="/consolidate" element={<ConsolidateScreen />} />
          <Route path="/bag/binder" element={<Navigate to="/binder" replace />} />
          <Route path="/bag/:ref" element={<BagScreen />} />
          <Route path="/labels" element={<LabelsScreen />} />
          <Route path="/pull" element={<PullListsScreen />} />
          <Route path="/pull/:id" element={<PullListScreen />} />
          <Route path="/stats" element={<StatsScreen />} />
          <Route path="/spares" element={<SparesScreen />} />
          <Route path="/sold" element={<SoldScreen />} />
          <Route path="/settings" element={<SettingsScreen />} />
          <Route path="/history" element={<HistoryScreen />} />
          <Route path="/more" element={<MoreScreen />} />
          <Route path="/binder" element={<BinderScreen />} />
          <Route path="/binder/:id" element={<BinderDetailScreen />} />
          <Route path="/prices" element={<PricesScreen />} />
          <Route path="/tasks" element={<TasksScreen />} />
          <Route path="/share" element={<ShareScreen />} />
          <Route path="/my-decks" element={<MyDecksScreen />} />
          <Route path="/my-decks/:id" element={<DeckDetailScreen />} />
          <Route path="/cubes" element={<MyDecksScreen cubes />} />
          <Route path="/cubes/:id" element={<DeckDetailScreen />} />
          <Route path="/cubes/:id/draft" element={<CubeDraftScreen />} />
          <Route path="/decks" element={<DecksScreen />} />
          <Route path="/decks/:format/:id" element={<DeckScreen />} />
          <Route path="/complete" element={<CompletionScreen />} />
          <Route path="/wishlist" element={<WishlistScreen />} />
          <Route path="/complete/precon/:id" element={<PreconScreen />} />
          <Route path="/complete/set/:code" element={<SetScreen />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}

export default function App() {
  return (
    <HashRouter>
      <ToastProvider>
        <CollectionProvider>
          <Shell />
        </CollectionProvider>
      </ToastProvider>
    </HashRouter>
  );
}
