// All routes. Each role area sits behind RequireRole and shares the Layout frame.
// Feature tasks (T24–T29) replace the placeholders with real pages.
import { createBrowserRouter, type RouteObject } from 'react-router';
import type { Role } from '@de/shared';
import { LoginPage } from '../features/auth/LoginPage.tsx';
import { RegisterPage } from '../features/auth/RegisterPage.tsx';
import { CustomerHome } from '../features/customer/CustomerHome.tsx';
import { OrdersPage } from '../features/customer/OrdersPage.tsx';
import { RestaurantPage } from '../features/customer/RestaurantPage.tsx';
import { TrackingPage } from '../features/customer/TrackingPage.tsx';
import { AlertsPage } from '../features/ops/AlertsPage.tsx';
import { AnalyticsPage } from '../features/ops/AnalyticsPage.tsx';
import { AuditPage } from '../features/ops/AuditPage.tsx';
import { ConfigPage } from '../features/ops/ConfigPage.tsx';
import { LiveMap } from '../features/ops/LiveMap.tsx';
import { OpsOrdersPage } from '../features/ops/OpsOrdersPage.tsx';
import { OrderDetailPage } from '../features/ops/OrderDetailPage.tsx';
import { EarningsPage } from '../features/rider/EarningsPage.tsx';
import { RiderHome } from '../features/rider/RiderHome.tsx';
import { MenuPage } from '../features/restaurant/MenuPage.tsx';
import { OrderQueue } from '../features/restaurant/OrderQueue.tsx';
import { HomeRedirect, RequireRole } from './guards.tsx';
import { Layout } from './Layout.tsx';

function area(role: Role, children: RouteObject[]): RouteObject {
  return {
    path: `/${role}`,
    element: (
      <RequireRole role={role}>
        <Layout role={role} />
      </RequireRole>
    ),
    children,
  };
}

export const routes: RouteObject[] = [
  { path: '/', element: <HomeRedirect /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  area('customer', [
    { index: true, element: <CustomerHome /> },
    { path: 'restaurants/:id', element: <RestaurantPage /> },
    { path: 'orders', element: <OrdersPage /> },
    { path: 'orders/:id', element: <TrackingPage /> },
  ]),
  area('restaurant', [
    { index: true, element: <OrderQueue /> },
    { path: 'menu', element: <MenuPage /> },
  ]),
  area('rider', [
    { index: true, element: <RiderHome /> },
    { path: 'earnings', element: <EarningsPage /> },
  ]),
  area('ops', [
    { index: true, element: <LiveMap /> },
    { path: 'orders', element: <OpsOrdersPage /> },
    { path: 'orders/:id', element: <OrderDetailPage /> },
    { path: 'audit', element: <AuditPage /> },
    { path: 'analytics', element: <AnalyticsPage /> },
    { path: 'config', element: <ConfigPage /> },
    { path: 'alerts', element: <AlertsPage /> },
  ]),
  { path: '*', element: <HomeRedirect /> },
];

export const createRouter = () => createBrowserRouter(routes);
