import { Link, useLocation } from 'react-router-dom';

import { Icon } from '../components/icons';
import { PageHeader } from '../components/ui';
import { useWorkspace } from '../layouts/AdminLayout';
import Rooms from './Rooms';
import Subjects from './Subjects';

/**
 * Subjects & Rooms — the catalog that schedules are built from, in one page.
 * /admin/subjects opens the Subjects tab, /admin/rooms the Rooms tab (old links keep working).
 */
export default function SubjectsRooms() {
  const { w } = useWorkspace();
  const { pathname } = useLocation();
  const rooms = pathname.startsWith('/admin/rooms');
  return (
    <>
      <PageHeader title="Subjects & Rooms" subtitle="What can be scheduled: the subjects your departments offer and the rooms and laboratories classes meet in." />
      <div className="tabs" role="tablist" style={{ marginBottom: 14 }}>
        <Link to="/admin/subjects" role="tab" aria-selected={!rooms} className={rooms ? 'tab-link' : 'tab-link on'}>
          <Icon name="book" size={15} /> Subjects <span className="n">{w.subjects.length}</span>
        </Link>
        <Link to="/admin/rooms" role="tab" aria-selected={rooms} className={rooms ? 'tab-link on' : 'tab-link'}>
          <Icon name="home" size={15} /> Rooms <span className="n">{w.rooms.length}</span>
        </Link>
      </div>
      {rooms ? <Rooms embedded /> : <Subjects embedded />}
    </>
  );
}
