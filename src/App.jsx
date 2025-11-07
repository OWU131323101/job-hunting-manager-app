import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, setDoc, deleteDoc, onSnapshot, collection, query, addDoc, updateDoc, Timestamp, where, orderBy } from 'firebase/firestore';

// Lucide React Icon Imports
// アイコンを使ってUIを分かりやすくします
import { Building, Briefcase, Calendar, FileText, User, Users, Phone, X, Edit2, Search, Plus, Trash2, Check, Send } from 'lucide-react';

// Firestoreのグローバル変数を使用
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : null;
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

// Firebaseサービスインスタンスの型定義
let db = null;
let auth = null;
let app = null;

// 汎用型定義
/**
 * @typedef {'companies' | 'agents' | 'calendar' | 'essays'} View
 */

/**
 * @typedef {'エントリー済' | '一次面接' | '二次面接' | '最終選考' | '内定' | 'お見送り'} Progress
 */

/**
 * @typedef {Object} Company
 * @property {string} id
 * @property {string} name 企業名
 * @property {string} industry 業界
 * @property {string} scale 規模
 * @property {number} preference 志望度 (1-5)
 * @property {Progress} progress 進捗
 * @property {string} contactAddress 登録アドレス
 * @property {string} agentId エージェントID (エージェントページのID)
 * @property {string} eventDetails イベント内容
 * @property {string} eventDate イベント日時 (ISO String)
 * @property {string} exam 試験
 * @property {string} deadline 試験資料提出期日 (ISO String)
 * @property {number} createdAt 作成日時 (timestamp)
 */

/**
 * @typedef {Object} Agent
 * @property {string} id
 * @property {string} name エージェント名
 * @property {string} person 担当者
 * @property {string} phone 緊急連絡先
 */

/**
 * @typedef {Object} Essay
 * @property {string} id
 * @property {string} question 質問内容
 * @property {string} answer 解答
 */


/**
 * ユーティリティ関数：FirestoreのタイムスタンプをDateオブジェクトに変換
 * @param {Timestamp|string} timestamp
 * @returns {Date|null}
 */
const toDate = (timestamp) => {
  if (timestamp instanceof Timestamp) {
    return timestamp.toDate();
  }
  if (typeof timestamp === 'string') {
    return new Date(timestamp);
  }
  return null;
};

// -----------------------------------------------------------------------------
// 認証・データベース初期化
// -----------------------------------------------------------------------------

/**
 * @returns {Promise<string>} ユーザーIDを返す
 */
const initializeFirebase = async () => {
  if (!firebaseConfig) {
    console.error("Firebase config is missing.");
    return 'anonymous';
  }

  try {
    if (!app) {
      app = initializeApp(firebaseConfig);
    }
    if (!db) {
      db = getFirestore(app);
      // setLogLevel('Debug'); // デバッグログを有効にする場合
    }
    if (!auth) {
      auth = getAuth(app);
    }

    // 認証
    await new Promise((resolve) => {
      const unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!user) {
          if (initialAuthToken) {
            await signInWithCustomToken(auth, initialAuthToken).catch(e => {
              console.error("Custom token sign-in failed, falling back to anonymous.", e);
              signInAnonymously(auth);
            });
          } else {
            await signInAnonymously(auth);
          }
        }
        unsubscribe();
        resolve();
      });
    });

    return auth.currentUser?.uid || crypto.randomUUID();

  } catch (error) {
    console.error("Firebase Initialization Error:", error);
    return 'anonymous';
  }
};

// -----------------------------------------------------------------------------
// UIコンポーネント
// -----------------------------------------------------------------------------

/**
 * アプリケーション全体で使用するモーダルコンポーネント
 * @param {{title: string, message: string, onConfirm: () => void, onCancel: () => void, showCancel: boolean}} props
 */
const Modal = ({ title, message, onConfirm, onCancel, showCancel = true }) => {
  return (
    <div className="fixed inset-0 bg-gray-900 bg-opacity-75 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-6 transform transition-all">
        <h3 className="text-xl font-bold text-gray-800 mb-4 border-b pb-2">{title}</h3>
        <p className="text-gray-600 mb-6">{message}</p>
        <div className="flex justify-end space-x-3">
          {showCancel && (
            <button
              onClick={onCancel}
              className="px-4 py-2 bg-gray-200 text-gray-700 font-semibold rounded-lg hover:bg-gray-300 transition"
            >
              キャンセル
            </button>
          )}
          <button
            onClick={onConfirm}
            className="px-4 py-2 bg-red-600 text-white font-semibold rounded-lg shadow-md hover:bg-red-700 transition"
          >
            {showCancel ? '削除' : 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
};


/**
 * メインナビゲーション
 * @param {{currentView: View, setView: (view: View) => void}} props
 */
const NavItem = ({ icon: Icon, title, currentView, targetView, setView }) => (
  <button
    onClick={() => setView(targetView)}
    className={`flex flex-col items-center justify-center p-2 sm:p-3 text-sm font-medium transition duration-150 ${
      currentView === targetView
        ? 'text-indigo-600 bg-indigo-50 border-b-2 border-indigo-600'
        : 'text-gray-500 hover:text-indigo-600 hover:bg-gray-50'
    }`}
  >
    <Icon className="w-5 h-5 mb-1" />
    <span className="hidden sm:block">{title}</span>
  </button>
);


// -----------------------------------------------------------------------------
// エージェント管理ビュー
// -----------------------------------------------------------------------------

/**
 * @param {{userId: string, agents: Agent[], setAgents: React.Dispatch<React.SetStateAction<Agent[]>>}} props
 */
const AgentsView = ({ userId, agents }) => {
  const initialFormState = { name: '', person: '', phone: '' };
  const [form, setForm] = useState(initialFormState);
  const [isEditing, setIsEditing] = useState(false);
  const [editId, setEditId] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const agentsCollectionRef = collection(db, 'artifacts', appId, 'users', userId, 'agents');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!db) return;
    try {
      if (isEditing && editId) {
        await updateDoc(doc(agentsCollectionRef, editId), form);
        console.log("Agent updated successfully.");
      } else {
        await addDoc(agentsCollectionRef, form);
        console.log("Agent added successfully.");
      }
      // フォームをリセット
      setForm(initialFormState);
      setIsEditing(false);
      setEditId(null);
    } catch (error) {
      console.error("Error submitting agent:", error);
    }
  };

  const handleEdit = (agent) => {
    setForm({ name: agent.name, person: agent.person, phone: agent.phone });
    setIsEditing(true);
    setEditId(agent.id);
  };

  const handleCancelEdit = () => {
    setForm(initialFormState);
    setIsEditing(false);
    setEditId(null);
  };

  const handleDelete = async () => {
    if (!db || !deleteTarget) return;
    try {
      await deleteDoc(doc(agentsCollectionRef, deleteTarget.id));
      console.log("Agent deleted successfully.");
      setShowDeleteModal(false);
      setDeleteTarget(null);
    } catch (error) {
      console.error("Error deleting agent:", error);
    }
  };

  const openDeleteModal = (agent) => {
    setDeleteTarget(agent);
    setShowDeleteModal(true);
  };


  return (
    <div className="p-4 bg-white rounded-xl shadow-lg h-full overflow-y-auto">
      <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center"><Users className="w-6 h-6 mr-2 text-indigo-500" />エージェント管理</h2>
      <p className="text-sm text-gray-500 mb-6">利用しているエージェントの情報を登録・管理します。登録されたエージェントは企業ページから選択できるようになります。</p>

      {/* エージェント登録/編集フォーム */}
      <div className="mb-8 p-4 border border-indigo-200 rounded-xl bg-indigo-50">
        <h3 className="text-lg font-semibold text-gray-700 mb-4">{isEditing ? 'エージェントを編集' : '新しいエージェントを登録'}</h3>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <input
            type="text"
            name="name"
            placeholder="エージェント名 (必須)"
            value={form.name}
            onChange={handleChange}
            required
            className="p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 transition"
          />
          <input
            type="text"
            name="person"
            placeholder="担当者名"
            value={form.person}
            onChange={handleChange}
            className="p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 transition"
          />
          <input
            type="tel"
            name="phone"
            placeholder="緊急連絡先"
            value={form.phone}
            onChange={handleChange}
            className="p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 transition"
          />
          <div className="md:col-span-3 flex justify-end space-x-3 mt-2">
            {isEditing && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-gray-200 rounded-lg hover:bg-gray-300 transition"
              >
                キャンセル
              </button>
            )}
            <button
              type="submit"
              className="px-6 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg shadow-md hover:bg-indigo-700 transition"
              disabled={!form.name}
            >
              <Plus className="w-4 h-4 inline mr-1" /> {isEditing ? '更新' : '登録'}
            </button>
          </div>
        </form>
      </div>

      {/* エージェントリスト */}
      <h3 className="text-xl font-semibold text-gray-800 mb-4 border-b pb-2">登録済みエージェント一覧 ({agents.length}件)</h3>
      <div className="space-y-4">
        {agents.length === 0 ? (
          <p className="text-gray-500 italic">まだエージェントが登録されていません。</p>
        ) : (
          agents.map((agent) => (
            <div key={agent.id} className="p-4 border border-gray-200 rounded-xl shadow-sm flex justify-between items-center bg-white hover:shadow-md transition">
              <div>
                <p className="text-lg font-bold text-gray-800 flex items-center">
                  <User className="w-4 h-4 mr-2 text-indigo-500" />
                  {agent.name}
                </p>
                <p className="text-sm text-gray-600 ml-6">担当: {agent.person || '未定'}</p>
                <p className="text-sm text-gray-600 ml-6 flex items-center">
                  <Phone className="w-3 h-3 mr-1" /> {agent.phone || '未登録'}
                </p>
              </div>
              <div className="flex space-x-2">
                <button
                  onClick={() => handleEdit(agent)}
                  className="p-2 text-indigo-600 hover:text-indigo-800 bg-indigo-100 rounded-full transition"
                  title="編集"
                >
                  <Edit2 className="w-5 h-5" />
                </button>
                <button
                  onClick={() => openDeleteModal(agent)}
                  className="p-2 text-red-600 hover:text-red-800 bg-red-100 rounded-full transition"
                  title="削除"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {showDeleteModal && deleteTarget && (
        <Modal
          title="エージェントの削除"
          message={`「${deleteTarget.name}」を削除してもよろしいですか？このエージェントを利用している企業情報も更新が必要になる場合があります。`}
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteModal(false)}
        />
      )}
    </div>
  );
};

// -----------------------------------------------------------------------------
// ESまとめビュー
// -----------------------------------------------------------------------------

/**
 * @param {{userId: string, essays: Essay[]}} props
 */
const EssaysView = ({ userId, essays }) => {
  const initialFormState = { question: '', answer: '' };
  const [form, setForm] = useState(initialFormState);
  const [isEditing, setIsEditing] = useState(false);
  const [editId, setEditId] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const essaysCollectionRef = collection(db, 'artifacts', appId, 'users', userId, 'essays');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!db) return;
    try {
      if (isEditing && editId) {
        await updateDoc(doc(essaysCollectionRef, editId), form);
      } else {
        await addDoc(essaysCollectionRef, form);
      }
      setForm(initialFormState);
      setIsEditing(false);
      setEditId(null);
    } catch (error) {
      console.error("Error submitting essay:", error);
    }
  };

  const handleEdit = (essay) => {
    setForm({ question: essay.question, answer: essay.answer });
    setIsEditing(true);
    setEditId(essay.id);
  };

  const handleCancelEdit = () => {
    setForm(initialFormState);
    setIsEditing(false);
    setEditId(null);
  };

  const handleDelete = async () => {
    if (!db || !deleteTarget) return;
    try {
      await deleteDoc(doc(essaysCollectionRef, deleteTarget.id));
      setShowDeleteModal(false);
      setDeleteTarget(null);
    } catch (error) {
      console.error("Error deleting essay:", error);
    }
  };

  const openDeleteModal = (essay) => {
    setDeleteTarget(essay);
    setShowDeleteModal(true);
  };

  return (
    <div className="p-4 bg-white rounded-xl shadow-lg h-full overflow-y-auto">
      <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center"><FileText className="w-6 h-6 mr-2 text-indigo-500" />ESまとめページ</h2>
      <p className="text-sm text-gray-500 mb-6">作成したESの質問内容と解答を登録・編集できます。志望企業ごとにESを効率的に管理しましょう。</p>

      {/* ES登録/編集フォーム */}
      <div className="mb-8 p-4 border border-indigo-200 rounded-xl bg-indigo-50">
        <h3 className="text-lg font-semibold text-gray-700 mb-4">{isEditing ? 'ESを編集' : '新しいESを登録'}</h3>
        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="text"
            name="question"
            placeholder="質問内容（例：学生時代に力を入れたこと）"
            value={form.question}
            onChange={handleChange}
            required
            className="w-full p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 transition"
          />
          <textarea
            name="answer"
            placeholder="解答（ES本文）"
            value={form.answer}
            onChange={handleChange}
            required
            rows="6"
            className="w-full p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 transition"
          />
          <div className="flex justify-end space-x-3 mt-2">
            {isEditing && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-gray-200 rounded-lg hover:bg-gray-300 transition"
              >
                キャンセル
              </button>
            )}
            <button
              type="submit"
              className="px-6 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg shadow-md hover:bg-indigo-700 transition"
              disabled={!form.question || !form.answer}
            >
              <Send className="w-4 h-4 inline mr-1" /> {isEditing ? '更新' : '登録'}
            </button>
          </div>
        </form>
      </div>

      {/* ESリスト */}
      <h3 className="text-xl font-semibold text-gray-800 mb-4 border-b pb-2">登録済みES一覧 ({essays.length}件)</h3>
      <div className="space-y-4">
        {essays.length === 0 ? (
          <p className="text-gray-500 italic">まだESが登録されていません。</p>
        ) : (
          essays.map((essay) => (
            <div key={essay.id} className="p-4 border border-gray-200 rounded-xl shadow-sm bg-white hover:shadow-md transition">
              <p className="text-lg font-bold text-gray-800 mb-2">{essay.question}</p>
              <div className="max-h-24 overflow-y-auto p-3 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700 whitespace-pre-wrap">
                {essay.answer}
              </div>
              <div className="flex justify-end space-x-2 mt-3">
                <button
                  onClick={() => handleEdit(essay)}
                  className="p-2 text-indigo-600 hover:text-indigo-800 bg-indigo-100 rounded-full transition"
                  title="編集"
                >
                  <Edit2 className="w-5 h-5" />
                </button>
                <button
                  onClick={() => openDeleteModal(essay)}
                  className="p-2 text-red-600 hover:text-red-800 bg-red-100 rounded-full transition"
                  title="削除"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {showDeleteModal && deleteTarget && (
        <Modal
          title="ESの削除"
          message={`質問「${deleteTarget.question.substring(0, 20)}...」のESを削除してもよろしいですか？`}
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteModal(false)}
        />
      )}
    </div>
  );
};


// -----------------------------------------------------------------------------
// 企業管理ビュー
// -----------------------------------------------------------------------------

/**
 * @param {{userId: string, companies: Company[], agents: Agent[]}} props
 */
const CompaniesView = ({ userId, companies, agents }) => {
  const progressOptions = ['エントリー済', '一次面接', '二次面接', '最終選考', '内定', 'お見送り'];
  const initialFormState = {
    name: '', industry: '', scale: '', preference: 3, progress: 'エントリー済', contactAddress: '',
    agentId: '', eventDetails: '', eventDate: '', exam: '', deadline: ''
  };

  const [form, setForm] = useState(initialFormState);
  const [isEditing, setIsEditing] = useState(false);
  const [editId, setEditId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterProgress, setFilterProgress] = useState('すべて'); // フィルタリング用
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const companiesCollectionRef = collection(db, 'artifacts', appId, 'users', userId, 'companies');

  const handleChange = (e) => {
    const { name, value, type } = e.target;
    setForm(prev => ({
      ...prev,
      [name]: type === 'number' ? parseInt(value, 10) : value
    }));
  };

  // フィルタリングされた企業リスト
  const filteredCompanies = useMemo(() => {
    let list = companies;

    // 進行度でフィルタ
    if (filterProgress !== 'すべて') {
      list = list.filter(c => c.progress === filterProgress);
    }

    // 検索語でフィルタ (企業名、業界、進捗で検索)
    if (searchTerm) {
      const lowerCaseSearch = searchTerm.toLowerCase();
      list = list.filter(c =>
        c.name.toLowerCase().includes(lowerCaseSearch) ||
        c.industry.toLowerCase().includes(lowerCaseSearch) ||
        c.progress.includes(searchTerm)
      );
    }

    // 作成日時でソート (新しい順)
    return list.sort((a, b) => b.createdAt - a.createdAt);
  }, [companies, searchTerm, filterProgress]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!db) return;

    // 進捗が「お見送り」の場合は削除処理
    if (form.progress === 'お見送り' && isEditing && editId) {
        setDeleteTarget({ id: editId, name: form.name });
        setShowDeleteModal(true);
        return;
    }

    const dataToSave = {
        ...form,
        // 日付をISO文字列で保存（FirestoreのTimestampにこだわらない）
        eventDate: form.eventDate || null,
        deadline: form.deadline || null,
        // 新規登録時のみcreatedAtを設定
        createdAt: isEditing ? companies.find(c => c.id === editId)?.createdAt : Date.now(),
    };

    try {
      if (isEditing && editId) {
        await updateDoc(doc(companiesCollectionRef, editId), dataToSave);
      } else {
        await addDoc(companiesCollectionRef, dataToSave);
      }
      // フォームをリセット
      setForm(initialFormState);
      setIsEditing(false);
      setEditId(null);
    } catch (error) {
      console.error("Error submitting company:", error);
    }
  };

  const handleEdit = (company) => {
    // 日付フィールドはISO文字列として設定
    setForm({
      ...company,
      preference: company.preference,
      eventDate: company.eventDate ? new Date(company.eventDate).toISOString().substring(0, 16) : '', // datetime-local形式に
      deadline: company.deadline ? new Date(company.deadline).toISOString().substring(0, 10) : '' // date形式に
    });
    setIsEditing(true);
    setEditId(company.id);
  };

  const handleCancelEdit = () => {
    setForm(initialFormState);
    setIsEditing(false);
    setEditId(null);
  };

  const handleDelete = async () => {
    if (!db || !deleteTarget) return;
    try {
      await deleteDoc(doc(companiesCollectionRef, deleteTarget.id));
      console.log(`Company ${deleteTarget.name} deleted successfully.`);

      // 編集モードを終了
      if (editId === deleteTarget.id) {
          setForm(initialFormState);
          setIsEditing(false);
          setEditId(null);
      }
      setShowDeleteModal(false);
      setDeleteTarget(null);

    } catch (error) {
      console.error("Error deleting company:", error);
    }
  };

  const openDeleteModal = (company) => {
    setDeleteTarget(company);
    setShowDeleteModal(true);
  };

  // 進捗が「お見送り」に変更された場合の確認メッセージ
  const confirmDeleteOnProgressChange = async (e) => {
    const { value } = e.target;
    setForm(prev => ({ ...prev, progress: value }));

    if (value === 'お見送り' && isEditing && editId) {
        // 更新後に削除するか確認
        setDeleteTarget({ id: editId, name: form.name });
        setShowDeleteModal(true);
        return;
    }
  };


  /**
   * 志望度を示すスターコンポーネント
   * @param {number} preference
   */
  const StarRating = ({ preference }) => (
    <div className="flex text-yellow-400">
      {[...Array(5)].map((_, i) => (
        <span key={i} className={`text-xl ${i < preference ? 'opacity-100' : 'opacity-30'}`}>★</span>
      ))}
    </div>
  );

  /**
   * 進捗に応じたバッジ
   * @param {Progress} progress
   */
  const ProgressBadge = ({ progress }) => {
    let color = 'bg-gray-200 text-gray-700';
    if (progress === '内定') color = 'bg-green-100 text-green-700 font-bold';
    else if (progress === '最終選考') color = 'bg-blue-100 text-blue-700';
    else if (progress === 'お見送り') color = 'bg-red-100 text-red-700';
    else if (progress.includes('面接')) color = 'bg-yellow-100 text-yellow-700';

    return <span className={`inline-flex items-center px-3 py-1 text-xs font-semibold rounded-full ${color}`}>{progress}</span>;
  };


  return (
    <div className="p-4 bg-white rounded-xl shadow-lg h-full overflow-y-auto">
      <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center"><Building className="w-6 h-6 mr-2 text-indigo-500" />企業管理ページ</h2>
      <p className="text-sm text-gray-500 mb-6">志望企業の詳細情報、進捗、予定を登録・管理します。「お見送り」にすると自動でリストから削除されます。</p>

      {/* 企業登録/編集フォーム */}
      <div className="mb-8 p-4 border border-indigo-200 rounded-xl bg-indigo-50">
        <h3 className="text-lg font-semibold text-gray-700 mb-4">{isEditing ? '企業を編集' : '新しい企業を登録'}</h3>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">

          {/* 企業名・業界・規模 */}
          <input type="text" name="name" placeholder="企業名 (必須)" value={form.name} onChange={handleChange} required className="col-span-1 p-3 border rounded-lg focus:ring-indigo-500 focus:border-indigo-500" />
          <input type="text" name="industry" placeholder="業界" value={form.industry} onChange={handleChange} className="col-span-1 p-3 border rounded-lg focus:ring-indigo-500 focus:border-indigo-500" />
          <input type="text" name="scale" placeholder="規模" value={form.scale} onChange={handleChange} className="col-span-1 p-3 border rounded-lg focus:ring-indigo-500 focus:border-indigo-500" />
          <input type="email" name="contactAddress" placeholder="登録アドレス" value={form.contactAddress} onChange={handleChange} className="col-span-1 p-3 border rounded-lg focus:ring-indigo-500 focus:border-indigo-500" />

          {/* 志望度・進捗 */}
          <div className="col-span-1 flex items-center p-3 border border-gray-300 rounded-lg bg-white">
            <label className="text-sm text-gray-600 mr-3 whitespace-nowrap">志望度:</label>
            <input type="range" name="preference" min="1" max="5" step="1" value={form.preference} onChange={handleChange} className="w-full" />
            <span className="ml-3 font-semibold text-indigo-600">{form.preference}</span>
          </div>
          <select
            name="progress"
            value={form.progress}
            onChange={isEditing ? confirmDeleteOnProgressChange : handleChange}
            required
            className="col-span-1 p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 bg-white"
          >
            {progressOptions.map(p => <option key={p} value={p}>{p}</option>)}
          </select>

          {/* エージェント */}
          <select
            name="agentId"
            value={form.agentId}
            onChange={handleChange}
            className="col-span-1 p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 bg-white"
          >
            <option value="">エージェント (任意)</option>
            {agents.map(a => <option key={a.id} value={a.id}>{a.name} ({a.person})</option>)}
          </select>

          {/* イベント内容・日時 (カレンダー連携用) */}
          <div className="col-span-2 md:col-span-1 lg:col-span-1 flex flex-col">
            <input type="text" name="eventDetails" placeholder="イベント内容（例：一次面接）" value={form.eventDetails} onChange={handleChange} className="p-3 border rounded-t-lg focus:ring-indigo-500 focus:border-indigo-500" />
            <input type="datetime-local" name="eventDate" value={form.eventDate} onChange={handleChange} className="p-3 border border-t-0 rounded-b-lg focus:ring-indigo-500 focus:border-indigo-500" />
          </div>

          {/* 試験・資料期日 */}
          <input type="text" name="exam" placeholder="試験内容（例：SPI、Webテスト）" value={form.exam} onChange={handleChange} className="col-span-1 p-3 border rounded-lg focus:ring-indigo-500 focus:border-indigo-500" />
          <div className="col-span-1 flex items-center p-3 border border-gray-300 rounded-lg bg-white">
            <label className="text-sm text-gray-600 mr-3 whitespace-nowrap">資料提出期日:</label>
            <input type="date" name="deadline" value={form.deadline} onChange={handleChange} className="w-full p-1 focus:ring-indigo-500 focus:border-indigo-500" />
          </div>


          <div className="lg:col-span-4 flex justify-end space-x-3 mt-2">
            {isEditing && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-4 py-2 text-sm font-semibold text-gray-600 bg-gray-200 rounded-lg hover:bg-gray-300 transition"
              >
                キャンセル
              </button>
            )}
            <button
              type="submit"
              className="px-6 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg shadow-md hover:bg-indigo-700 transition"
              disabled={!form.name || !form.progress}
            >
              <Plus className="w-4 h-4 inline mr-1" /> {isEditing ? '更新' : '登録'}
            </button>
          </div>
        </form>
      </div>

      {/* 検索・フィルタリング */}
      <div className="mb-6 flex flex-col sm:flex-row space-y-3 sm:space-y-0 sm:space-x-4">
        <div className="relative flex-grow">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder="企業名、業界、進捗などで検索..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full p-3 pl-10 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 transition"
          />
          {searchTerm && (
            <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-500 hover:text-gray-700"
                title="クリア"
            >
                <X className="w-5 h-5" />
            </button>
          )}
        </div>
        <select
          value={filterProgress}
          onChange={(e) => setFilterProgress(e.target.value)}
          className="p-3 border border-gray-300 rounded-lg focus:ring-indigo-500 focus:border-indigo-500 bg-white"
        >
          <option value="すべて">進捗 (すべて)</option>
          {progressOptions.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>


      {/* 企業リスト */}
      <h3 className="text-xl font-semibold text-gray-800 mb-4 border-b pb-2">該当企業一覧 ({filteredCompanies.length}件)</h3>
      <div className="space-y-4">
        {filteredCompanies.length === 0 ? (
          <p className="text-gray-500 italic">条件に合う企業は登録されていません。</p>
        ) : (
          filteredCompanies.map((company) => {
            const agentName = agents.find(a => a.id === company.agentId)?.name || 'なし';
            const eventDate = company.eventDate ? new Date(company.eventDate).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }) : '未定';
            const deadline = company.deadline ? new Date(company.deadline).toLocaleDateString('ja-JP', { dateStyle: 'short' }) : '未定';

            return (
              <div key={company.id} className="p-5 border border-gray-200 rounded-xl shadow-md bg-white hover:shadow-lg transition">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <p className="text-2xl font-bold text-gray-800">{company.name}</p>
                  </div>
                  <div className="flex space-x-2">
                    <button
                      onClick={() => handleEdit(company)}
                      className="p-2 text-indigo-600 hover:text-indigo-800 bg-indigo-100 rounded-full transition"
                      title="編集"
                    >
                      <Edit2 className="w-5 h-5" />
                    </button>
                    <button
                      onClick={() => openDeleteModal(company)}
                      className="p-2 text-red-600 hover:text-red-800 bg-red-100 rounded-full transition"
                      title="削除"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 mb-4 border-b pb-3">
                    <ProgressBadge progress={company.progress} />
                    <StarRating preference={company.preference} />
                    <span className="text-sm text-gray-600">業界: {company.industry || '-'}</span>
                    <span className="text-sm text-gray-600">規模: {company.scale || '-'}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm text-gray-700">
                    <p className="flex items-center"><User className="w-4 h-4 mr-2 text-indigo-400" />エージェント: <span className='font-semibold ml-1'>{agentName}</span></p>
                    <p className="flex items-center"><Mail className="w-4 h-4 mr-2 text-indigo-400" />アドレス: {company.contactAddress || '-'}</p>
                    <p className="flex items-center"><Calendar className="w-4 h-4 mr-2 text-indigo-400" />イベント: <span className='font-semibold ml-1'>{company.eventDetails}</span> ({eventDate})</p>
                    <p className="flex items-center"><Briefcase className="w-4 h-4 mr-2 text-indigo-400" />試験: {company.exam || '-'}</p>
                    <p className="flex items-center"><Check className="w-4 h-4 mr-2 text-indigo-400" />資料期限: {deadline}</p>
                </div>

              </div>
            );
          })
        )}
      </div>

      {showDeleteModal && deleteTarget && (
        <Modal
          title={`企業を${deleteTarget.progress === 'お見送り' ? '削除' : '確認'}します`}
          message={
            deleteTarget.progress === 'お見送り'
            ? `進捗を「お見送り」に変更したため、企業「${deleteTarget.name}」をリストから完全に削除します。よろしいですか？`
            : `企業「${deleteTarget.name}」を削除してもよろしいですか？`
          }
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteModal(false)}
        />
      )}
    </div>
  );
};


// -----------------------------------------------------------------------------
// カレンダービュー
// -----------------------------------------------------------------------------

/**
 * @param {Object} props
 * @param {Company[]} props.companies
 */
const CalendarView = ({ companies }) => {
  const [currentDate, setCurrentDate] = useState(new Date());

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth(); // 0-11

  // 月の最初の日と最後の日を取得
  const firstDayOfMonth = new Date(year, month, 1).getDay(); // 0 (日) - 6 (土)
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // カレンダーグリッドを作成
  const calendarDays = [];
  // 前月の日付
  for (let i = 0; i < firstDayOfMonth; i++) {
    calendarDays.push({ date: null, isCurrentMonth: false });
  }
  // 今月の日付
  for (let i = 1; i <= daysInMonth; i++) {
    calendarDays.push({ date: new Date(year, month, i), isCurrentMonth: true });
  }

  // 企業イベントデータを整理
  const eventsByDate = useMemo(() => {
    const events = {};
    companies.forEach(company => {
      if (company.eventDate) {
        const date = new Date(company.eventDate);
        const key = date.toISOString().split('T')[0];
        if (!events[key]) {
          events[key] = [];
        }
        events[key].push(company);
      }
    });
    return events;
  }, [companies]);

  const goToPrevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const goToNextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const goToToday = () => {
    setCurrentDate(new Date());
  };

  const dayOfWeek = ['日', '月', '火', '水', '木', '金', '土'];
  const todayKey = new Date().toISOString().split('T')[0];

  return (
    <div className="p-4 bg-white rounded-xl shadow-lg h-full overflow-y-auto">
      <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center"><Calendar className="w-6 h-6 mr-2 text-indigo-500" />就活カレンダー</h2>

      {/* カレンダーヘッダー */}
      <div className="flex justify-between items-center mb-4 p-3 bg-indigo-50 rounded-lg">
        <button onClick={goToPrevMonth} className="p-2 rounded-full hover:bg-indigo-100 transition">
          <svg className="w-6 h-6 text-indigo-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7"></path></svg>
        </button>
        <div className="flex items-center space-x-4">
          <h3 className="text-xl font-semibold text-gray-800 whitespace-nowrap">
            {year}年 {month + 1}月
          </h3>
          <button onClick={goToToday} className="px-3 py-1 text-sm font-semibold text-white bg-indigo-600 rounded-full hover:bg-indigo-700 transition">
            今日
          </button>
        </div>
        <button onClick={goToNextMonth} className="p-2 rounded-full hover:bg-indigo-100 transition">
          <svg className="w-6 h-6 text-indigo-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"></path></svg>
        </button>
      </div>

      {/* カレンダー本体 */}
      <div className="grid grid-cols-7 gap-1">
        {/* 曜日ヘッダー */}
        {dayOfWeek.map((day, index) => (
          <div key={day} className={`text-center py-2 font-bold text-sm rounded-t-lg ${index === 0 ? 'text-red-500' : index === 6 ? 'text-blue-500' : 'text-gray-700'}`}>
            {day}
          </div>
        ))}

        {/* 日付セル */}
        {calendarDays.map((dayObj, index) => {
          if (!dayObj.date) {
            return <div key={index} className="aspect-square bg-gray-100 border border-gray-200"></div>;
          }

          const date = dayObj.date;
          const dateKey = date.toISOString().split('T')[0];
          const isToday = dateKey === todayKey;
          const events = eventsByDate[dateKey] || [];
          const day = date.getDate();

          return (
            <div
              key={index}
              className={`aspect-square p-1 sm:p-2 border rounded-lg overflow-hidden transition cursor-default
                ${isToday ? 'bg-indigo-100 border-indigo-500 shadow-md' : 'bg-white border-gray-200'}
                hover:shadow-lg
              `}
            >
              <div className={`text-right font-semibold text-sm ${isToday ? 'text-indigo-800' : 'text-gray-800'}`}>
                {day}
              </div>
              <div className="mt-1 space-y-1 h-3/4 overflow-y-auto">
                {events.map((event, i) => (
                  <div key={i} className="bg-indigo-500 text-white text-xs font-medium rounded-full px-2 py-0.5 truncate" title={`${event.name}: ${event.eventDetails}`}>
                    {event.name}
                  </div>
                ))}
                {events.length === 0 && <div className="text-xs text-gray-400 text-center italic mt-2">予定なし</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};


// -----------------------------------------------------------------------------
// メインアプリケーション
// -----------------------------------------------------------------------------

/**
 * @param {string} dateString
 * @returns {number}
 */
const dateStringToTimestamp = (dateString) => {
    if (!dateString) return 0;
    // ISO string (e.g., '2025-11-06T10:00') -> Date object -> timestamp
    return new Date(dateString).getTime();
}

const App = () => {
  const [view, setView] = useState('companies');
  const [userId, setUserId] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [agents, setAgents] = useState([]);
  const [essays, setEssays] = useState([]);
  const [error, setError] = useState(null);

  // 1. Firebase初期化と認証
  useEffect(() => {
    initializeFirebase()
      .then(id => {
        setUserId(id);
        setIsAuthReady(true);
      })
      .catch(err => {
        console.error("Initialization Failed:", err);
        setError("Firebaseの初期化に失敗しました。コンソールを確認してください。");
        setIsAuthReady(true);
      });
  }, []);

  // 2. Firestoreデータリスナー
  useEffect(() => {
    if (!db || !userId) return;

    // 企業情報リスナー
    const unsubscribeCompanies = onSnapshot(
      collection(db, 'artifacts', appId, 'users', userId, 'companies'),
      (snapshot) => {
        const companyList = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
          // FirestoreのTimestampはDate.now()で保存するため、そのまま使用
          createdAt: doc.data().createdAt || 0
        }));

        // 「お見送り」の企業を自動削除するロジック
        const companiesToDelete = companyList.filter(c => c.progress === 'お見送り');
        companiesToDelete.forEach(async (company) => {
            await deleteDoc(doc(db, 'artifacts', appId, 'users', userId, 'companies', company.id));
            console.log(`Auto-deleted company (お見送り): ${company.name}`);
        });

        // 削除対象を除外したリストをStateに設定
        setCompanies(companyList.filter(c => c.progress !== 'お見送り'));
      },
      (err) => console.error("Error fetching companies:", err)
    );

    // エージェント情報リスナー
    const unsubscribeAgents = onSnapshot(
      collection(db, 'artifacts', appId, 'users', userId, 'agents'),
      (snapshot) => {
        const agentList = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setAgents(agentList);
      },
      (err) => console.error("Error fetching agents:", err)
    );

    // ES情報リスナー
    const unsubscribeEssays = onSnapshot(
      collection(db, 'artifacts', appId, 'users', userId, 'essays'),
      (snapshot) => {
        const essayList = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setEssays(essayList);
      },
      (err) => console.error("Error fetching essays:", err)
    );

    // クリーンアップ関数
    return () => {
      unsubscribeCompanies();
      unsubscribeAgents();
      unsubscribeEssays();
    };
  }, [userId, isAuthReady]); // userIdとisAuthReadyが変わるたびに再設定

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-red-50 p-4">
        <div className="text-center p-6 bg-white rounded-xl shadow-lg">
          <h1 className="text-xl font-bold text-red-600">エラーが発生しました</h1>
          <p className="text-gray-600 mt-2">{error}</p>
        </div>
      </div>
    );
  }

  if (!isAuthReady) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="text-xl text-gray-600">
            <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-indigo-500 inline-block" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            認証とデータ読み込み中...
        </div>
      </div>
    );
  }

  const renderView = () => {
    switch (view) {
      case 'companies':
        return <CompaniesView userId={userId} companies={companies} agents={agents} />;
      case 'agents':
        return <AgentsView userId={userId} agents={agents} />;
      case 'calendar':
        return <CalendarView companies={companies} />;
      case 'essays':
        return <EssaysView userId={userId} essays={essays} />;
      default:
        return <CompaniesView userId={userId} companies={companies} agents={agents} />;
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 font-inter antialiased flex flex-col">
      {/* ヘッダー/ナビゲーション */}
      <header className="bg-white shadow-md sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4 border-b">
            <h1 className="text-2xl font-extrabold text-indigo-700 flex items-center">
              <Briefcase className="w-6 h-6 mr-2" />
              就活情報マネージャー
            </h1>
            <div className="text-xs text-gray-500 truncate sm:text-sm">
                <span className="font-semibold">User ID:</span> {userId}
            </div>
          </div>
          <nav className="flex space-x-1 sm:space-x-2 -mb-px">
            <NavItem icon={Building} title="企業ページ" currentView={view} targetView="companies" setView={setView} />
            <NavItem icon={Users} title="エージェント" currentView={view} targetView="agents" setView={setView} />
            <NavItem icon={FileText} title="ESまとめ" currentView={view} targetView="essays" setView={setView} />
            <NavItem icon={Calendar} title="カレンダー" currentView={view} targetView="calendar" setView={setView} />
          </nav>
        </div>
      </header>

      {/* メインコンテンツ */}
      <main className="flex-grow p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {renderView()}
      </main>

      {/* Tailwind CSSのロードスクリプト (JSXでは不要だが、HTMLファイルとして利用される前提で) */}
      <script src="https://cdn.tailwindcss.com"></script>
    </div>
  );
};

// mail icon for companies view
const Mail = ({ className }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <rect width="20" height="16" x="2" y="4" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
);


export default App;