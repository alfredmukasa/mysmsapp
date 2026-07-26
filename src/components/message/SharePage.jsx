import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

const setMetaTag = (attr, key, content) => {
  let tag = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attr, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
};

const SharePage = () => {
  const [searchParams] = useSearchParams();
  const message = searchParams.get('message') || '';
  const category = searchParams.get('category') || '';
  const userName = searchParams.get('user') || '';
  const iconUrl = searchParams.get('icon') || '';

  useEffect(() => {
    // Update document title
    document.title = `Shared Message from ${userName}`;

    setMetaTag('property', 'og:title', `Message shared by ${userName}`);
    setMetaTag('property', 'og:description', message);
    setMetaTag('property', 'og:image', iconUrl);
    setMetaTag('property', 'og:type', 'website');

    setMetaTag('name', 'twitter:card', 'summary_large_image');
    setMetaTag('name', 'twitter:title', `Message shared by ${userName}`);
    setMetaTag('name', 'twitter:description', message);
    setMetaTag('name', 'twitter:image', iconUrl);
  }, [userName, message, iconUrl]);

  return (
    <div className="share-page">
      <div className="share-container">
        <div className="share-card">
          <div className="share-header">
            <img src={iconUrl} alt={category} className="category-icon" />
            <h1 className="category-title">{category}</h1>
          </div>
          
          <div className="share-content">
            <div className="message-bubble">
              <p>{message}</p>
            </div>
            <div className="share-author">
              Shared by {userName}
            </div>
          </div>

          <div className="share-footer">
            <a href="/" className="create-button">
              Create Your Own Message
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SharePage;