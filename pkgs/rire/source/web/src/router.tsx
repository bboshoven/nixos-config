import { createRouter } from '@solidjs/router';
import {
  Login,
  Workspace,
  NewRunPage,
  RunPage,
  ConfigurePage,
  ConfigurationOverview,
  CreateConfiguration,
  EditConfiguration,
  NotFound,
} from './screens';

export const Router = createRouter({
  routes: [
    { path: '/login', component: Login },
    {
      path: '/',
      component: Workspace,
      children: [
        { path: '/', component: NewRunPage },
        { path: '/runs/:id', component: RunPage },
        {
          path: '/configure',
          component: ConfigurePage,
          children: [
            {
              path: '/',
              component: () => <ConfigurationOverview kind="workflows" />,
            },
            {
              path: '/workflows',
              component: () => <ConfigurationOverview kind="workflows" />,
            },
            {
              path: '/schedules',
              component: () => <ConfigurationOverview kind="schedules" />,
            },
            {
              path: '/webhooks',
              component: () => <ConfigurationOverview kind="webhooks" />,
            },
            {
              path: '/workflows/new',
              component: () => <CreateConfiguration kind="workflows" />,
            },
            {
              path: '/schedules/new',
              component: () => <CreateConfiguration kind="schedules" />,
            },
            {
              path: '/webhooks/new',
              component: () => <CreateConfiguration kind="webhooks" />,
            },
            {
              path: '/workflows/:id/edit',
              component: () => <EditConfiguration kind="workflows" />,
            },
            {
              path: '/schedules/:id/edit',
              component: () => <EditConfiguration kind="schedules" />,
            },
            {
              path: '/webhooks/:id/edit',
              component: () => <EditConfiguration kind="webhooks" />,
            },
          ],
        },
        { path: '*404', component: NotFound },
      ],
    },
  ],
});
